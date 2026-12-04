const assert = require('node:assert/strict');
const fs = require('node:fs');
const {JSDOM} = require('jsdom');
const dom = new JSDOM(fs.readFileSync('static/index.html','utf8'),{url:'http://127.0.0.1:8080/#/live',runScripts:'outside-only'});
const {window}=dom,{document}=window; window.scrollTo=()=>{};
let running=false, submitted=null;
window.fetch=async (url,init={})=>{
  let data={};
  if(url==='/api/meta')data={authenticated:true,defaults:{},platforms:[]};
  else if(url==='/api/live/status')data={enabled:true,running,...(running?{input:'receiving',destinations:[{name:'Telegram',status:'sending',attempts:1}]}:{})};
  else if(url==='/api/live/start'){submitted=JSON.parse(init.body);running=true;data={ok:true,server:'rtmp://127.0.0.1:1935/live',key:'test-obs-key'};}
  else if(url==='/api/live/stop'){running=false;data={ok:true};}
  else throw Error('unexpected '+url);
  return {ok:true,status:200,json:async()=>data};
};
window.eval(['static/assets/i18n.js','static/assets/app.js','static/assets/live.js'].map(f=>fs.readFileSync(f,'utf8')).join('\n'));
const tick=()=>new Promise(r=>setTimeout(r,0));
async function wait(f){for(let i=0;i<200;i++){if(f())return;await tick()}throw Error('timeout')}
(async()=>{
  await wait(()=>document.querySelector('#liveStart'));
  const form=document.querySelector('#liveStart'); form.elements.server0.value='rtmps://stream.example/live';form.elements.key0.value='dest-secret';
  form.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  await wait(()=>document.querySelector('#liveObsKey'));
  assert.equal(submitted.destinations.length,1); assert.equal(submitted.destinations[0].key,'dest-secret');
  assert.equal(document.querySelector('#liveObsKey').type,'password');
  assert.equal(document.querySelector('#liveObsKey').value,'test-obs-key');
  assert.equal(window.localStorage.getItem('test-obs-key'),null);
  assert.match(document.querySelector('#view').textContent,/در حال ارسال/);
  document.querySelector('[data-act="live.toggleKey"]').click(); assert.equal(document.querySelector('#liveObsKey').type,'text');
  document.querySelector('[data-act="live.stop"]').click(); await wait(()=>document.querySelector('#liveStart'));
  assert.equal(running,false); assert.equal(document.querySelector('#liveStart').elements.key0.value,'');
  console.log('optional live panel input, status, secret handling, stop OK'); dom.window.close();
})().catch(e=>{console.error(e);dom.window.close();process.exitCode=1});
