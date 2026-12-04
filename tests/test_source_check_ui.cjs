// Rule option, default, saved state and report warnings in the actual DOM.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {JSDOM} = require('jsdom');
const dom = new JSDOM(fs.readFileSync('static/index.html','utf8'), {url:'https://example.test/#/jobs',runScripts:'outside-only'});
const {window}=dom, {document}=window;
window.scrollTo=()=>{};
let jobs=[], writes=[];
window.fetch=async (url, init={})=>{
 let data={}; const method=init.method || 'GET';
 if(url==='/api/meta') data={authenticated:true,defaults:{},platforms:[]};
 else if(url==='/api/feeds') data={feeds:[{id:1,title:'News',url:'https://example.test/',enabled:1}]};
 else if(url==='/api/topics') data={topics:[{id:2,name:'Topic',enabled:1}]};
 else if(url==='/api/destinations') data={destinations:[{id:1,name:'Channel',chat_id:'1',enabled:1}]};
 else if(url==='/api/jobs' && method==='GET') data={jobs};
 else if(url==='/api/jobs' && method==='POST') {
  const b=JSON.parse(init.body); writes.push(b); jobs=[{...b,id:1,schedule_times:JSON.stringify(b.schedule_times),feed_ids:[1],topic_ids:[2],destination_ids:[1]}]; data={ok:true,id:1};
 } else if(url==='/api/jobs/1' && method==='PATCH') {
  const b=JSON.parse(init.body); writes.push(b); jobs[0]={...jobs[0],...b,schedule_times:JSON.stringify(b.schedule_times)}; data={ok:true};
 } else if(url==='/api/jobs/1/run') data={ok:true,job_name:'Rule',dry_run:true,fetched:2,in_window:2,matched:1,events:[{code:'source_overlap',level:'warn',params:{title:'Headline',sources:'two.test'}}],previews:[{message:'<a href="javascript:alert(1)">unsafe</a> <a href="https://safe.test">safe</a> <img src=x onerror=alert(1)>'}]};
 else throw Error('Unexpected '+url+' '+method);
 return {ok:true,status:200,json:async()=>data};
};
window.eval(['static/assets/i18n.js','static/assets/app.js'].map(f=>fs.readFileSync(f,'utf8')).join('\n'));
const tick=()=>new Promise(r=>setTimeout(r,0));
async function waitFor(f){for(let i=0;i<100;i++){if(f())return;await tick()}throw Error('timeout')}
const q=s=>{const e=document.querySelector(s);assert.ok(e,s);return e};
(async()=>{
 await waitFor(()=>document.querySelector('[data-act="job.new"]'));
 q('[data-act="job.new"]').click(); await waitFor(()=>document.querySelector('#jobForm'));
 assert.equal(q('#jobForm [data-tg="source_check"]').getAttribute('aria-pressed'),'false');
 assert.match(q('#jobForm').textContent,/اثبات صحت نیست/);
 for(const name of ['show_topic','show_hashtag','show_link','show_source','show_signature']) assert.equal(q('#jobForm [data-tg="'+name+'"]').getAttribute('aria-pressed'),'true');
 q('#jobForm [data-tg="show_link"]').click();
 q('#jobForm [name="name"]').value='Rule'; q('#jobForm [name="interval_minutes"]').value='30';
 q('#jobForm [data-tg="source_check"]').click();
 q('.modal-foot [data-act="submit"]').click();
 await waitFor(()=>writes.length===1 && document.querySelector('[data-act="job.edit"]'));
 assert.equal(writes[0].source_check,1); assert.equal(writes[0].show_link,0);
 q('[data-act="job.edit"]').click(); await waitFor(()=>document.querySelector('#jobForm'));
 assert.equal(q('#jobForm [data-tg="source_check"]').getAttribute('aria-pressed'),'true');
 assert.equal(q('#jobForm [data-tg="show_link"]').getAttribute('aria-pressed'),'false');
 q('#jobForm [data-tg="source_check"]').click();
 for(const kind of ['feed_ids','topic_ids','destination_ids']) q('#jobForm [data-kind="'+kind+'"][data-act="draft.pick"]').click();
 q('.modal-foot [data-act="submit"]').click();
 await waitFor(()=>writes.length===2 && document.querySelector('[data-act="job.dry"]'));
 assert.equal(writes[1].source_check,0);
 for(const kind of ['feed_ids','topic_ids','destination_ids']) assert.deepEqual(writes[1][kind],[]);
 q('[data-act="job.dry"]').click(); await waitFor(()=>document.querySelector('.modal-body')?.textContent.includes('two.test'));
 assert.match(q('.modal-body').textContent,/اثبات صحت نیست/);
 assert.equal(document.querySelectorAll('.previewbox a').length,1);
 assert.equal(q('.previewbox a').getAttribute('href'),'https://safe.test');
 assert.equal(document.querySelector('.previewbox img'),null);
 console.log('source comparison rule UI and warning OK'); dom.window.close();
})().catch(e=>{console.error(e);dom.window.close();process.exitCode=1});
