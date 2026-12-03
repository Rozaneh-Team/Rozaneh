"""Source headline overlap is optional, bounded and never claims fact-checking."""
import sqlite3
import unittest
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient
from app import config, db, feeds, pipeline, publish, source_check
from app.main import app

TITLE = 'A major company announced a new international agreement today'


def item(title=TITLE, link='https://one.test/article'):
    return {'title': title, 'link': link, 'summary': '', 'image': '', 'published': ''}


class HeadlineIndexTests(unittest.TestCase):
    def test_exact_match_not_independence_and_obvious_mirrors_excluded(self):
        index = source_check.HeadlineIndex()
        index.add_feed({'url':'https://one.test/rss'}, [item()])
        index.add_feed({'url':'https://www.two.test/rss?secret=hidden'}, [item(link='https://two.test/story')])
        index.add_feed({'url':'https://mirror.test/rss'}, [item(link='https://one.test/other')])
        index.add_feed({'url':'https://sub.one.test/rss'}, [item(link='https://sub.one.test/other')])
        self.assertEqual(index.compare('https://one.test/rss', item()), ['two.test'])
        self.assertEqual(index.compare('https://one.test/rss', item(TITLE.replace('announced','denied'))), [])
        self.assertEqual(index.compare('https://one.test/rss', item(TITLE + ' not true')), [])
        self.assertEqual(index.compare('https://one.test/rss', item(TITLE + '?')), [])
        self.assertEqual(index.compare('https://one.test/rss', item(link='')), [])
        self.assertEqual(index.compare('not a url', item()), [])

    def test_persian_normalization_small_titles_and_bound(self):
        index = source_check.HeadlineIndex()
        name = 'وزير کشور امروز از برگزاری یک نشست جدید خبر داد'
        target = 'وزیر کشور امروز از برگزاری یک نشست جدید خبر داد'
        rows = [item(name, 'https://two.test/story')] + [item('tiny')]*source_check.MAX_PER_SOURCE
        index.add_feed({'url':'https://two.test/rss'}, rows)
        self.assertTrue(index.truncated)
        self.assertEqual(index.compare('https://one.test/rss', item(target)), ['two.test'])
        self.assertEqual(index.compare('https://one.test/rss', item('tiny')), [])
        self.assertLessEqual(sum(len(v) for v in index.entries.values()), source_check.MAX_PER_SOURCE)


class PipelineSourceCheckTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.conn = sqlite3.connect(':memory:', check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.conn.executescript(db.SCHEMA)
        self.patcher = patch.object(db, '_CONN', self.conn)
        self.patcher.start()
        self.feed_rows = [{'id':1,'title':'one','url':'https://one.test/rss'},
                          {'id':2,'title':'two','url':'https://two.test/rss'}]
        self.dests = [{'id':1,'name':'destination','platform':'webhook'}]
        self.job = {'id':1,'name':'rule','translate':0,'include_summary':0,'send_image':0,'source_check':1}

    def tearDown(self):
        self.patcher.stop(); self.conn.close()

    async def run_case(self, *, dry_run=False, error=False, compare_error=False, enabled=True):
        async def fetch(feed):
            if error and feed['id'] == 2:
                raise feeds.FeedError('offline')
            return [item(link=f'https://{("one" if feed["id"] == 1 else "two")}.test/article')]
        fetch_mock = AsyncMock(side_effect=fetch)
        send = AsyncMock(return_value=(True,'ok'))
        # Second source already exists in archive: it still supplies comparison
        # evidence, while only the first is eligible to publish.
        seen_hash = feeds.item_hash(self.feed_rows[1]['url'], item(link='https://two.test/article'))
        job = {**self.job, 'source_check':int(enabled)}
        with patch.object(pipeline, '_load_feeds', return_value=self.feed_rows), \
             patch.object(pipeline, '_load_destinations', return_value=self.dests), \
             patch.object(pipeline, '_load_topics', return_value=[]), \
             patch.object(feeds, 'fetch_source', fetch_mock), \
             patch.object(pipeline, '_seen', side_effect=lambda hashes: set(hashes) & {seen_hash}), \
             patch.object(publish, 'send_message', send), \
             patch.object(pipeline, '_finish_job'), patch.object(pipeline, 'config_send_delay', return_value=0):
            if compare_error:
                with patch.object(source_check.HeadlineIndex, 'compare', side_effect=RuntimeError('broken')):
                    report = await pipeline.run_job(job, force=True, dry_run=dry_run)
            else:
                report = await pipeline.run_job(job, force=True, dry_run=dry_run)
        self.assertEqual(fetch_mock.await_count, 2, 'no extra source requests')
        return report, send

    async def test_seen_source_supplies_evidence_before_send(self):
        report, send = await self.run_case()
        self.assertEqual(report['sent'], 1)
        self.assertEqual(send.await_count, 1)
        event = next(e for e in report['events'] if e['code']=='source_overlap')
        self.assertEqual(event['params']['sources'], 'two.test')
        log = db.query_one("SELECT message,level FROM logs WHERE code='source_overlap'")
        self.assertEqual(log['level'], 'warn')
        self.assertIn('اثبات صحت نیست', log['message'])

    async def test_missing_source_warns_but_publication_continues(self):
        report, send = await self.run_case(error=True)
        self.assertEqual(report['sent'], 1)
        self.assertEqual(send.await_count, 1)
        self.assertIn('source_unconfirmed', [e['code'] for e in report['events']])
        self.assertIn('source_partial', [e['code'] for e in report['events']])

    async def test_check_failure_does_not_block_publication(self):
        report, send = await self.run_case(compare_error=True)
        self.assertEqual(report['sent'], 1)
        self.assertEqual(send.await_count, 1)
        self.assertIn('source_check_error', [e['code'] for e in report['events']])

    async def test_dry_run_reports_evidence_without_post_or_db_write(self):
        report, send = await self.run_case(dry_run=True)
        send.assert_not_awaited()
        self.assertEqual(report['previews'][0]['source_check'], {'status':'headline_overlap', 'sources':['two.test'], 'partial':False})
        self.assertFalse(db.query('SELECT * FROM items'))
        self.assertFalse(db.query('SELECT * FROM logs'))

    async def test_disabled_does_not_compare_or_emit_warnings(self):
        with patch.object(source_check.HeadlineIndex, 'add_feed', side_effect=AssertionError('not expected')):
            report, send = await self.run_case(enabled=False)
        self.assertEqual(report['sent'], 1)
        self.assertEqual(send.await_count, 1)
        self.assertFalse(any(e['code'].startswith('source_') for e in report['events']))


class SourceCheckAPITests(unittest.TestCase):
    def setUp(self):
        self.conn = sqlite3.connect(':memory:', check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.conn.executescript(db.SCHEMA)
        self.db_patch = patch.object(db, '_CONN', self.conn); self.db_patch.start(); db._seed()
        self.sched = patch.object(config, 'SCHEDULER_ENABLED', False); self.sched.start()
        self.client = TestClient(app); self.client.__enter__()
        self.client.post('/api/login', json={'password':config.BOOTSTRAP_PASSWORD})

    def tearDown(self):
        self.client.__exit__(None,None,None); self.sched.stop(); self.db_patch.stop(); self.conn.close()

    def test_create_update_and_backup_restore(self):
        ident = self.client.post('/api/jobs',json={'name':'rule'}).json()['id']
        self.assertEqual(self.client.get('/api/jobs').json()['jobs'][0]['source_check'], 0)
        response = self.client.patch(f'/api/jobs/{ident}',json={'source_check':True})
        self.assertEqual(response.json()['job']['source_check'], 1)
        backup = self.client.get('/api/admin/export').json()
        self.assertEqual(backup['jobs'][0]['source_check'], 1)
        result = self.client.post('/api/admin/import',json={'confirm':True,'payload':{'jobs':backup['jobs']}})
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(self.client.get('/api/jobs').json()['jobs'][0]['source_check'], 1)
        result = self.client.post('/api/admin/import',json={'confirm':True,'payload':{'jobs':[{'name':'legacy'}]}})
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(self.client.get('/api/jobs').json()['jobs'][0]['source_check'], 0)
        ident = self.client.post('/api/jobs',json={'name':'on','source_check':True}).json()['id']
        self.assertEqual(db.query_one('SELECT source_check FROM jobs WHERE id=?',(ident,))['source_check'],1)

    def test_migration_preserves_existing_rule_off_by_default(self):
        conn=sqlite3.connect(':memory:', check_same_thread=False); conn.row_factory=sqlite3.Row
        conn.executescript(db.SCHEMA.replace('    source_check    INTEGER NOT NULL DEFAULT 0,\n',''))
        conn.execute("INSERT INTO jobs(name,created_at) VALUES('existing','today')");conn.commit()
        try:
            with patch.object(db, '_CONN', conn): db._migrate()
            row=conn.execute('SELECT name,source_check FROM jobs').fetchone()
            self.assertEqual((row['name'],row['source_check']),('existing',0))
        finally: conn.close()


if __name__ == '__main__': unittest.main()
