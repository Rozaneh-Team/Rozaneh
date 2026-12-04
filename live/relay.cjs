'use strict';
// Private, optional single-stream relay. Controlled only through stdin/stdout.
// Stream keys and destination URLs must never be written to console or logs.
const readline = require('node:readline');
const {spawn} = require('node:child_process');
const crypto = require('node:crypto');
const Logger = require('node-media-server/src/node_core_logger');
const RtmpServer = require('node-media-server/src/node_rtmp_server');
const ctx = require('node-media-server/src/node_core_ctx');
Logger.setLogType(0);
const secret = crypto.randomBytes(24).toString('hex');
const path = '/live/' + secret;
let server, session = null, publisher = null, generation = 0;
let shuttingDown = false;
const reply = value => process.stdout.write(JSON.stringify(value) + '\n');
function stopRelay(relay) {
  if (relay.timer) clearTimeout(relay.timer);
  relay.timer = null;
  if (relay.child) { relay.child.kill(); relay.child = null; }
}
function stopAll() {
  generation++;
  if (!session) return;
  for (const relay of session.destinations) { stopRelay(relay); relay.status = 'waiting'; }
}
function launch(relay, run) {
  if (!publisher || generation !== run || shuttingDown) return;
  relay.status = 'connecting'; relay.attempts++;
  const args = ['-nostdin','-hide_banner','-loglevel','quiet',
    '-i', `rtmp://127.0.0.1:${session.port}${path}`, '-c', 'copy',
    '-f', 'flv', '-progress', 'pipe:3', relay.url];
  let child;
  try {
    child = spawn(session.ffmpeg, args, {stdio:['ignore','ignore','ignore','pipe'], windowsHide:true});
  } catch (_) { relay.status = 'failed'; return; }
  relay.child = child;
  let text = '';
  child.stdio[3].on('data', chunk => {
    if (relay.child !== child || !publisher || generation !== run) return;
    text += chunk.toString(); if (text.length > 4096) text = text.slice(-4096);
    if (/out_time_(?:ms|us)=\d*[1-9]\d*/.test(text)) relay.status = 'sending';
  });
  child.on('error', () => { relay.status = 'failed'; });
  child.on('close', () => {
    if (relay.child !== child) return;
    relay.child = null;
    if (!publisher || generation !== run || shuttingDown) { relay.status = 'waiting'; return; }
    if (relay.attempts >= 3) { relay.status = 'failed'; return; }
    relay.status = 'retrying';
    relay.timer = setTimeout(() => launch(relay, run), 5000);
  });
}
ctx.nodeEvent.on('prePublish', (id, streamPath) => {
  if (!session || streamPath !== path || publisher) ctx.sessions.get(id)?.reject();
});
ctx.nodeEvent.on('postPublish', (id, streamPath) => {
  if (!session || streamPath !== path) return;
  publisher = id; const run = ++generation;
  for (const relay of session.destinations) { relay.attempts = 0; launch(relay, run); }
});
ctx.nodeEvent.on('donePublish', id => {
  if (publisher !== id) return;
  publisher = null; stopAll();
});
ctx.nodeEvent.on('prePlay', (id, streamPath) => {
  if (!session || streamPath !== path) ctx.sessions.get(id)?.reject();
});
function status() {
  return {running: !!session, input: publisher ? 'receiving' : 'waiting',
    destinations: session ? session.destinations.map(({name,status,attempts})=>({name,status,attempts})) : []};
}
function quit() {
  shuttingDown = true; publisher = null; stopAll();
  if (server) { server.stop(); server = null; }
  session = null;
}
process.on('SIGTERM', () => { quit(); process.exit(0); });
process.on('SIGINT', () => { quit(); process.exit(0); });
process.stdin.on('end', () => { quit(); process.exit(0); });
const lines = readline.createInterface({input:process.stdin, crlfDelay:Infinity});
lines.on('line', line => {
  let cmd;
  try { cmd = JSON.parse(line); } catch (_) { reply({ok:false,error:'invalid'}); return; }
  if (cmd.type === 'start') {
    if (session || server || !Array.isArray(cmd.destinations) || cmd.destinations.length < 1 || cmd.destinations.length > 3) { reply({ok:false,error:'invalid'}); return; }
    session = {port:cmd.port,ffmpeg:cmd.ffmpeg, destinations:cmd.destinations.map(d=>({name:d.name,url:d.url,status:'waiting',attempts:0,child:null,timer:null}))};
    server = new RtmpServer({rtmp:{port:cmd.port,chunk_size:60000,gop_cache:false,ping:30,ping_timeout:60}});
    // Deliberately loopback only: remote use requires a separately secured tunnel.
    server.tcpServer.maxConnections = 8;
    server.tcpServer.once('error', () => { quit(); reply({ok:false,error:'port_unavailable'}); process.exit(1); });
    server.tcpServer.listen(cmd.port, '127.0.0.1', () => reply({ok:true,port:cmd.port,key:secret}));
  } else if (cmd.type === 'status') reply({ok:true,...status()});
  else if (cmd.type === 'stop') { quit(); reply({ok:true}); process.exit(0); }
  else reply({ok:false,error:'invalid'});
});
