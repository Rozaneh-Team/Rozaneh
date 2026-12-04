"""Safety, API and end-to-end loopback tests for the opt-in OBS relay."""
import asyncio
import ipaddress
import json
import socket
import os
from pathlib import Path
import shutil
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from app import config, db, live
from app.main import app

ROOT = Path(__file__).resolve().parents[1]
RELAY_DEPS = ROOT / 'live/node_modules/node-media-server'

class LiveValidationTests(unittest.IsolatedAsyncioTestCase):
    async def test_validated_urls_and_local_destinations_denied(self):
        sample = [{'name':'Telegram', 'server':'rtmps://example.test/live', 'key':'secret-token'}]
        public = [(2,1,6,'',('8.8.8.8',443))]
        private = [(2,1,6,'',('127.0.0.1',1935))]
        loop = asyncio.get_running_loop()
        with patch.object(loop, 'getaddrinfo', return_value=public):
            self.assertEqual((await live._destination(sample[0]))['url'],'rtmps://example.test/live/secret-token')
            for server in ('file:///etc/passwd','https://example.test/','rtmp://user:password@example.test/live', 'rtmp://example.test/live?secret=x'):
                with self.assertRaises(live.LiveError): await live._destination({**sample[0],'server':server})
            with self.assertRaises(live.LiveError): await live._destination({**sample[0], 'key':'bad\nkey'})
        with patch.object(loop, 'getaddrinfo', return_value=private):
            with self.assertRaises(live.LiveError): await live._destination(sample[0])

    async def test_disabled_and_invalid_count(self):
        with patch.dict(os.environ, {'LIVE_ENABLED':'0'}):
            self.assertFalse((await live.status())['enabled'])
            with self.assertRaises(live.LiveError): await live.start([{}])
        with patch.dict(os.environ, {'LIVE_ENABLED':'1'}):
            with self.assertRaises(live.LiveError): await live.start([{}] * 4)

class LiveApiTests(unittest.TestCase):
    def test_auth_origin_and_validation_never_echoes_keys(self):
        conn=sqlite3.connect(':memory:',check_same_thread=False); conn.row_factory=sqlite3.Row; conn.executescript(db.SCHEMA)
        with patch.object(db,'_CONN',conn), patch.object(config,'SCHEDULER_ENABLED',False), patch.dict(os.environ,{'LIVE_ENABLED':'0'}):
            db._seed()
            with TestClient(app) as client:
                self.assertEqual(client.get('/api/live/status').status_code,401)
                client.post('/api/login',json={'password':config.BOOTSTRAP_PASSWORD})
                self.assertFalse(client.get('/api/live/status').json()['enabled'])
                secret='unique-secret-'+'a'*2100
                bad=client.post('/api/live/start',json={'destinations':[{'name':'x','server':'rtmp://example.test/live','key':secret}]})
                self.assertEqual(bad.status_code,422); self.assertNotIn(secret,bad.text)
                cross=client.post('/api/live/stop',headers={'origin':'https://evil.example'},json={})
                self.assertEqual(cross.status_code,403)
        conn.close()

@unittest.skipUnless(shutil.which('node') and shutil.which('ffmpeg') and RELAY_DEPS.is_dir(), 'Node, ffmpeg and npm relay dependencies required')
class LiveEndToEndTests(unittest.IsolatedAsyncioTestCase):
    async def wait_until(self, predicate, timeout=20):
        async def wait():
            while True:
                value = await live.status()
                if predicate(value): return value
                await asyncio.sleep(.25)
        return await asyncio.wait_for(wait(),timeout)

    async def test_relay_forwards_and_handles_destination_failure_and_input_end(self):
        # The sink is a second isolated loopback RTMP server, not an external account.
        def free_port():
            with socket.socket() as sock:
                sock.bind(("127.0.0.1", 0))
                return sock.getsockname()[1]
        input_port, sink_port, bad_port = free_port(), free_port(), free_port()
        while len({input_port, sink_port, bad_port}) < 3:
            input_port, sink_port, bad_port = free_port(), free_port(), free_port()
        with tempfile.TemporaryDirectory() as tmp:
            script=Path(tmp)/'sink.cjs'
            module = json.dumps(str(RELAY_DEPS))
            script.write_text(f"""const root={module};
const log=require(root+'/src/node_core_logger');log.setLogType(0);
const Server=require(root+'/src/node_rtmp_server');const ctx=require(root+'/src/node_core_ctx');
const s=new Server({{rtmp:{{port:{sink_port},chunk_size:60000,gop_cache:false,ping:30,ping_timeout:60}}}});
ctx.nodeEvent.on('postPublish',()=>console.log('received'));s.tcpServer.listen({sink_port},'127.0.0.1',()=>console.log('ready'));""")
            sink=await asyncio.create_subprocess_exec('node',str(script),stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.DEVNULL)
            source=None
            try:
                self.assertEqual((await asyncio.wait_for(sink.stdout.readline(),5)).strip(), b'ready')
                async def local_destination(item): return item
                with patch.dict(os.environ,{'LIVE_ENABLED':'1','LIVE_RTMP_PORT':str(input_port)}), patch.object(live,'_destination',side_effect=local_destination):
                    result=await live.start([{'name':'good','url':f'rtmp://127.0.0.1:{sink_port}/live/test'}, {'name':'second','url':f'rtmp://127.0.0.1:{sink_port}/live/test2'}, {'name':'bad','url':f'rtmp://127.0.0.1:{bad_port}/live/test'}])
                    self.assertTrue(result['key']); self.assertEqual(result['server'],f'rtmp://127.0.0.1:{input_port}/live')
                    source=await asyncio.create_subprocess_exec('ffmpeg','-nostdin','-hide_banner','-loglevel','error','-re','-f','lavfi','-i','testsrc=size=320x240:rate=15','-f','lavfi','-i','sine=frequency=1000','-c:v','libx264','-preset','ultrafast','-threads','1','-pix_fmt','yuv420p','-g','30','-c:a','aac','-f','flv',result['server']+'/'+result['key'],stdout=asyncio.subprocess.DEVNULL,stderr=asyncio.subprocess.DEVNULL)
                    self.assertEqual((await asyncio.wait_for(sink.stdout.readline(),15)).strip(),b'received')
                    self.assertEqual((await asyncio.wait_for(sink.stdout.readline(),15)).strip(),b'received')
                    status=await self.wait_until(lambda x: x.get('input')=='receiving' and sum(d['status']=='sending' for d in x.get('destinations',[]))==2 and x['destinations'][2]['status']=='failed', timeout=25)
                    self.assertEqual([d['name'] for d in status['destinations']],['good','second','bad'])
                    self.assertEqual(status['destinations'][2]['attempts'],3)
                    self.assertNotIn(result['key'],json.dumps(status))
                    source.terminate(); await asyncio.wait_for(source.wait(),5); source=None
                    status=await self.wait_until(lambda x:x.get('input')=='waiting')
                    self.assertTrue(all(d['status']=='waiting' for d in status['destinations']))
                    await live.stop(); self.assertFalse((await live.status())['running'])
            finally:
                await live.stop()
                if source and source.returncode is None: source.kill(); await source.wait()
                if sink.returncode is None: sink.kill(); await sink.wait()

if __name__=='__main__': unittest.main()
