"""Release regressions: safe restores, authentication and repeat publication."""
import json
import sqlite3
import unittest
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient
from app import config, db, feeds, pipeline, publish
from app.main import app


class ReleaseApiTests(unittest.TestCase):
    def setUp(self):
        self.conn = sqlite3.connect(':memory:', check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.conn.executescript(db.SCHEMA)
        self.p = patch.object(db, '_CONN', self.conn); self.p.start()
        db._seed()
        self.s = patch.object(config, 'SCHEDULER_ENABLED', False); self.s.start()
        self.client = TestClient(app); self.client.__enter__()
        self.assertEqual(self.client.post('/api/login', json={'password':config.BOOTSTRAP_PASSWORD}).status_code, 200)

    def tearDown(self):
        self.client.__exit__(None, None, None); self.s.stop(); self.p.stop(); self.conn.close()

    def test_restore_roundtrip_preserves_ids_and_lists_but_not_secrets(self):
        now = db.now_iso()
        db.execute('INSERT INTO feeds(id,title,url,created_at) VALUES(?,?,?,?)', (27,'feed','https://example.test',now))
        db.execute('INSERT INTO topics(id,name,created_at) VALUES(?,?,?)', (31,'topic',now))
        db.execute('INSERT INTO destinations(id,name,chat_id,bot_token,created_at) VALUES(?,?,?,?,?)', (42,'dest','chat','secret',now))
        db.execute('INSERT INTO jobs(id,name,feed_ids,topic_ids,destination_ids,source_check,created_at) VALUES(?,?,?,?,?,?,?)',
                   (56,'job','[27]','[31]','[42]',1,now))
        exported = self.client.get('/api/admin/export').json()
        self.assertNotIn('secret', json.dumps(exported))
        response = self.client.post('/api/admin/import', json={'confirm':True,'payload':exported})
        self.assertEqual(response.status_code, 200, response.text)
        job = db.query_one('SELECT * FROM jobs WHERE id=56')
        self.assertEqual([json.loads(job[x]) for x in ('feed_ids','topic_ids','destination_ids')], [[27],[31],[42]])
        self.assertEqual(job['source_check'], 1)
        self.assertEqual(db.query_one('SELECT bot_token FROM destinations WHERE id=42')['bot_token'], '')

    def test_restore_rollback_and_empty_sections(self):
        db.execute('INSERT INTO feeds(id,title,url,created_at) VALUES(?,?,?,?)',(4,'original','https://example.test',db.now_iso()))
        payload = {'feeds':[{'id':8,'title':'replacement','url':'https://new.test'}],
                   'jobs':[{'id':1,'name':'invalid','feed_ids':'bad json'}]}
        result = self.client.post('/api/admin/import', json={'confirm':True,'payload':payload})
        self.assertEqual(result.status_code, 400)
        self.assertEqual(db.query('SELECT id,title FROM feeds'), [{'id':4,'title':'original'}])
        payload['jobs'] = [{'id':1,'name':'a'}, {'id':1,'name':'duplicate'}]
        self.assertEqual(self.client.post('/api/admin/import', json={'confirm':True,'payload':payload}).status_code, 400)
        self.assertEqual(db.query('SELECT id,title FROM feeds'), [{'id':4,'title':'original'}])
        self.assertEqual(self.client.post('/api/admin/import', json={'confirm':True,'payload':{'feeds':[]}}).status_code, 200)
        self.assertEqual(db.query('SELECT * FROM feeds'), [])

    def test_password_requires_session_and_invalid_settings_do_not_change_key(self):
        with TestClient(app) as other:
            result = other.post('/api/password', json={'current_password': config.BOOTSTRAP_PASSWORD,'new_password':'new-password'})
            self.assertEqual(result.status_code, 401)
        db.set_setting('openai_api_key','existing')
        r = self.client.patch('/api/settings', json={'openai_api_key':'replacement','timezone':'Not/A_Timezone'})
        self.assertEqual(r.status_code, 400)
        self.assertEqual(db.get_setting('openai_api_key'),'existing')

    def test_ignored_insert_returns_zero_not_last_id(self):
        now = db.now_iso()
        first = db.execute('INSERT INTO items(hash,title,created_at) VALUES(?,?,?)',('duplicate','first',now))
        db.execute('INSERT INTO items(hash,title,created_at) VALUES(?,?,?)',('other','other',now))
        self.assertGreater(first,0)
        self.assertEqual(db.execute('INSERT OR IGNORE INTO items(hash,title,created_at) VALUES(?,?,?)',('duplicate','x',now)),0)


class RepeatTests(unittest.IsolatedAsyncioTestCase):
    async def test_repeat_updates_matching_item_not_most_recent(self):
        conn = sqlite3.connect(':memory:', check_same_thread=False); conn.row_factory = sqlite3.Row
        conn.executescript(db.SCHEMA)
        with patch.object(db,'_CONN',conn):
            feed = {'id':1,'title':'feed','url':'https://example.test/feed'}
            item = {'title':'A headline','link':'https://example.test/story','summary':'','image':'','published':''}
            digest = feeds.item_hash(feed['url'],item)
            db.execute('INSERT INTO items(hash,title,status,created_at) VALUES(?,?,?,?)',(digest,'original','old',db.now_iso()))
            db.execute('INSERT INTO items(hash,title,status,created_at) VALUES(?,?,?,?)',('other','unrelated','old',db.now_iso()))
            job = {'id':1,'name':'repeat','only_unseen':0,'translate':0,'include_summary':0,'send_image':0}
            with patch.object(pipeline,'_load_feeds',return_value=[feed]), patch.object(pipeline,'_load_destinations',return_value=[{'id':1,'platform':'telegram','name':'dest'}]), patch.object(pipeline,'_load_topics',return_value=[]), patch.object(feeds,'fetch_source',new=AsyncMock(return_value=[item])), patch.object(feeds,'within_window',return_value=True), patch.object(publish,'send_message',new=AsyncMock(return_value=(True,'ok'))), patch.object(pipeline,'_finish_job'), patch.object(pipeline,'config_send_delay',return_value=0):
                report = await pipeline.run_job(job,force=True)
            self.assertEqual(report['sent'],1)
            self.assertEqual(db.query_one('SELECT status FROM items WHERE hash=?',(digest,))['status'],'sent')
            self.assertEqual(db.query_one('SELECT status FROM items WHERE hash=?',('other',))['status'],'old')
        conn.close()
