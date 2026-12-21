'use strict';
// Isolate the handler from the live listener, SSH, VAPID and real auth records.
const { test } = require('node:test');
const fs = require('node:fs'), assert = require('node:assert/strict');
const src = fs.readFileSync(require('node:path').join(__dirname,'../server.mjs'),'utf8');
const start = src.indexOf('async function cbnFlowHandler('), stop = src.indexOf('\nfunction toMB(', start);
assert(start>0 && stop>start);
const make = new Function('sshExec','saveFlow','jsonSend',src.slice(start,stop)+'\nreturn cbnFlowHandler;');
const record = () => ({ ok:true, status:'000000',timestamp:Date.now(),data:{respCode:'000000',userData:{fee:1200,finBalance:'12.00',flow:10,flowAll:10,flowUserd:0}} });
async function request(body, options={}, relay) {
  let status, output, calls=0, saved=[];
  const req = { method: 'POST', ...options, headers: {host:'unit.invalid','content-type':'application/json',...options.headers},
    async *[Symbol.asyncIterator]() { yield Buffer.from(typeof body==='string'?body:JSON.stringify(body)); }};
  await make(async cmd=>{
    calls++;
    assert.match(cmd,/http:\/\/192\.168\.0\.1:8090\/cgi-bin\/flow\/cbn\n$/);
    assert.deepEqual(JSON.parse(Buffer.from(cmd.match(/printf '%s' '([^']+)'/)[1],'base64')),body);
    return relay();
  }, f=>saved.push(f),(_,v,st=200)=>{ status=st;output=v; })(req,{});
  return {status,output,calls,saved};
}
test('protected behind existing authenticated routing; reject before SSH', async()=>{
  const auth=src.indexOf('if (!isAuthed(req)'), route=src.indexOf("if (rel === '/api/flow/cbn')");assert(auth>0 && route>auth);
  for(const [body,opts,code] of [ [record(),{method:'GET'},405], ['{',{},400], ['X'.repeat(4097),{},413],
    [record(),{headers:{'sec-fetch-site':'cross-site'}},403],[record(),{headers:{origin:'https://different.invalid'}},403],
    [record(),{headers:{'content-type':'text/plain'}},415], [{action:'query',url:'outside.invalid'},{},400],
    [{...record(),sessionId:'SYNTHETIC'},{},400], [{...record(),ok:false},{},400] ]) {
    const r=await request(body,opts);assert.equal(r.status,code);assert.equal(r.calls,0);assert.deepEqual(r.saved,[]);
  }
});
test('query never writes; apply updates cache only after a confirmed response',async()=>{
  const q=record();const a=await request({action:'query'},{},()=>JSON.stringify(q)+'\n200');assert.deepEqual(a,{status:200,output:q,calls:1,saved:[]});
  const f={source:'cbnApi',ok:true,remainingGB:1,balanceYuan:12}; const b=await request(q,{},()=>JSON.stringify(f)+'\n200');assert.deepEqual(b,{status:200,output:f,calls:1,saved:[f]});
  for(const [raw,code] of [['invalid',503],['{"error":"bad"}\n422',422],['{"error":"wait"}\n409',409],['{}\n200',503]]){
    const e=await request(q,{},()=>raw); assert.equal(e.status,code); assert.equal(e.calls,1);assert.deepEqual(e.saved,[]);
  }
});
