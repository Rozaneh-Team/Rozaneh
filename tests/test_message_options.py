"""Message options apply equally to text, photo captions and archived resends."""
import json
import sqlite3
import unittest
from unittest.mock import AsyncMock, patch
from fastapi.testclient import TestClient
from app import config, db, feeds, pipeline, publish
from app.main import app

KEYS = ('show_topic', 'show_hashtag', 'show_link', 'show_source', 'show_signature')

class MessageOptionsTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.conn = sqlite3.connect(':memory:', check_same_thread=False)
        self.conn.row_factory = sqlite3.Row; self.conn.executescript(db.SCHEMA)
        self.p = patch.object(db, '_CONN', self.conn); self.p.start(); db._seed()
        db.set_setting('global_footer','Global signature')
        self.item = {'title':'Headline', 'summary':'Body text', 'topic':'📰 Topic #Topic',
                     'link':'https://example.test/article', 'feed_title':'Example source'}
        self.dest = {'platform':'telegram', 'parse_mode':'HTML', 'footer':'Channel signature'}

    def tearDown(self):
        self.p.stop(); self.conn.close()

    def test_independent_controls_for_text_and_caption(self):
        for key, needle in [('show_topic','📰 Topic'), ('show_hashtag','#Topic'), ('show_link','https://example.test/article'), ('show_source','Example source'), ('show_signature','Channel signature')]:
            for renderer in (publish.render_item, publish.render_caption):
                with self.subTest(key=key,renderer=renderer.__name__):
                    off = renderer({**self.item, '_format_options':{key:False}},self.dest)
                    on = renderer(self.item,self.dest)
                    self.assertIn(needle,on); self.assertNotIn(needle,off)
                    if key == 'show_signature': self.assertNotIn('Global signature',off)
        for renderer in (publish.render_item, publish.render_caption):
            result = renderer({**self.item, '_format_options':dict.fromkeys(KEYS,False)},self.dest)
            self.assertIn('Headline', result); self.assertIn('Body text', result)
            self.assertNotIn('Topic', result); self.assertNotIn('https://',result)

    async def test_archive_preview_and_resend_preserve_choices(self):
        item = {**self.item, 'hash':'digest', 'image':'https://image.test/a.jpg',
                '_format_options':{'show_link':False, 'show_hashtag':False, 'include_summary':False, 'send_image':False}}
        ident = pipeline._insert_item(item)
        db.execute('INSERT INTO destinations(name,platform,chat_id,created_at) VALUES(?,?,?,?)',('channel','telegram','channel',db.now_iso()))
        preview = await pipeline.preview_item(ident)
        self.assertNotIn('https://example.test/article', preview['message'])
        self.assertNotIn('#Topic', preview['message'])
        self.assertNotIn('Body text', preview['message'])
        sent = AsyncMock(return_value=(True,'ok'))
        with patch.object(publish,'send_message',sent), patch.object(publish,'fetch_image',new=AsyncMock()) as image, patch.object(pipeline,'config_send_delay',return_value=0):
            result = await pipeline.resend_item(ident)
        self.assertTrue(result['ok']); image.assert_not_awaited()
        self.assertNotIn('https://example.test/article',sent.await_args.args[1])

    async def test_actual_pipeline_keeps_options_in_preview_and_archive(self):
        item = {'title':'Story', 'summary':'Some details', 'link':'https://news.test/a','image':'','published':''}
        feed = {'id': 1, 'title':'News','url':'https://news.test/feed'}
        job = {'id':1,'name':'rule','translate':0,'include_summary':1,'send_image':0,'show_link':0,'show_source':0,'show_topic':0,'show_hashtag':0,'show_signature':0}
        with patch.object(pipeline,'_load_feeds',return_value=[feed]), patch.object(pipeline,'_load_destinations',return_value=[self.dest | {'id':1,'name':'c'}]), patch.object(pipeline,'_load_topics',return_value=[]), patch.object(feeds,'fetch_source',new=AsyncMock(return_value=[item])), patch.object(feeds,'within_window',return_value=True), patch.object(publish,'send_message',new=AsyncMock(return_value=(True,'ok'))) as sender, patch.object(pipeline,'_finish_job'), patch.object(pipeline,'config_send_delay',return_value=0):
            dry = await pipeline.run_job(job,force=True,dry_run=True)
            await pipeline.run_job(job,force=True)
        self.assertNotIn('https://news.test/a',dry['previews'][0]['message'])
        self.assertNotIn('https://news.test/a',sender.await_args.args[1])
        saved = db.query_one('SELECT * FROM items')
        self.assertFalse(json.loads(saved['format_options'])['show_link'])
        self.assertNotIn('https://news.test/a',(await pipeline.preview_item(saved['id']))['message'])

class MigrationTests(unittest.TestCase):
    def test_existing_rules_default_to_visible(self):
        conn = sqlite3.connect(':memory:', check_same_thread=False); conn.row_factory = sqlite3.Row
        old_schema = db.SCHEMA
        for key in KEYS:
            old_schema = old_schema.replace(f"    {key:<16} INTEGER NOT NULL DEFAULT 1,\n", "")
        old_schema = old_schema.replace("    format_options TEXT DEFAULT '{}',\n", "")
        conn.executescript(old_schema)
        conn.execute("INSERT INTO jobs(name,created_at) VALUES(?,?)", ('existing',db.now_iso()))
        conn.commit()
        with patch.object(db, '_CONN', conn):
            db._migrate()
            job = db.query_one('SELECT * FROM jobs')
            self.assertTrue(all(job[k] == 1 for k in KEYS))
            self.assertIn('format_options', {r['name'] for r in db.query('PRAGMA table_info(items)')})
        conn.close()


class OptionsApiTests(unittest.TestCase):
    def test_create_edit_and_backup(self):
        conn=sqlite3.connect(':memory:',check_same_thread=False); conn.row_factory=sqlite3.Row; conn.executescript(db.SCHEMA)
        with patch.object(db,'_CONN',conn), patch.object(config,'SCHEDULER_ENABLED',False):
            db._seed()
            with TestClient(app) as client:
                client.post('/api/login',json={'password':config.BOOTSTRAP_PASSWORD})
                created=client.post('/api/jobs',json={'name':'x', **dict.fromkeys(KEYS,False)}).json()
                job=client.get('/api/jobs').json()['jobs'][0]
                self.assertTrue(all(job[k]==0 for k in KEYS))
                backup=client.get('/api/admin/export').json()
                self.assertEqual(client.patch('/api/jobs/'+str(created['id']),json=dict.fromkeys(KEYS,True)).status_code,200)
                self.assertEqual(client.post('/api/admin/import',json={'confirm':True,'payload':backup}).status_code,200)
                job=client.get('/api/jobs').json()['jobs'][0]
                self.assertTrue(all(job[k]==0 for k in KEYS))
        conn.close()

if __name__=='__main__': unittest.main()
