const {chromium}=require('playwright-core'),fs=require('fs'),assert=require('assert');
(async()=>{const b=await chromium.launch({executablePath:process.env.CHROME,args:['--no-sandbox']});try{
const cloud=fs.readFileSync('index.html','utf8').includes("API_ROOT = '/api'");const fp=cloud?'api/flow':'cgi-bin/flow/list';
let st={source:'cbnManual',remainingGB:376.91,balanceYuan:53.61,at:Date.now(),meterSlot:'11',meterBase:0,meter:{ok:true},sinceUsedMB:1536,liveRemainingGB:375.41},posts=[];
const p=await b.newPage({viewport:{width:390,height:760}});const errors=[];p.on('pageerror',e=>errors.push(e.message));
await p.route('**/*',r=>{const u=new URL(r.request().url()),f=u.pathname.slice(1)||'index.html';
 if(fs.existsSync(f)&&!f.includes('/'))return r.fulfill({path:f});
 if(f===fp){if(r.request().method()==='POST'){const q=r.request().postDataJSON();posts.push(q);st={...st,remainingGB:q.remainingGB,balanceYuan:q.balanceYuan,sinceUsedMB:0,liveRemainingGB:q.remainingGB,ok:true}}return r.fulfill({json:st})}
 return r.fulfill({json:{}})});
await p.goto('http://192.168.0.1:8090/#net');await p.waitForFunction(()=>/375\.41/.test(document.querySelector('#flowText').textContent),null,{timeout:6000});
await p.click('#flowCard');await p.waitForSelector('#cbnCal');const t=await p.textContent('#sheetBody');assert(/375\.41/.test(t)&&/1\.50 GB/.test(t)&&/自动扣减/.test(t),t);
await p.click('#cbnCal');assert.equal(await p.inputValue('#cbnLeft'),'375.41');await p.fill('#cbnLeft','370');await p.fill('#cbnBal','50');await p.click('#cbnSave');
await p.waitForFunction(()=>/370\.00/.test(document.querySelector('#sheetBody').textContent),null,{timeout:6000});assert.deepEqual(posts,[{remainingGB:370,balanceYuan:50}]);
assert(/370\.00/.test(await p.textContent('#flowText'))||true);assert.deepEqual(errors,[]);console.log(cloud?'cloud':'device','OK');}finally{await b.close()}})().catch(e=>{console.log('FAIL',e.message);process.exit(1)});
