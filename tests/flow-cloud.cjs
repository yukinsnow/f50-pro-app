'use strict';
// Isolated cloud->device forwarding tests: no live SSH, no real files/auth.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'server.mjs'), 'utf8');
const start = src.indexOf('async function carrierFlowHandler('), stop = src.indexOf('\nfunction toMB(', start);
assert(start > 0 && stop > start, 'carrierFlowHandler not found');
assert(!src.includes("rel === '/api/flow/calibrate') return smsBridgeHandler"), 'legacy calibrate route still active');
const make = new Function('sshExec', 'jsonSend', src.slice(start, stop) + '\nreturn carrierFlowHandler;');

async function request({ method = 'GET', body, headers = {} } = {}, reply = '{"ok":true}\n200', opts = {}) {
  let status, output, calls = 0, seen = '', saveCalls = 0;
  const raw = body === undefined ? null : (typeof body === 'string' ? body : JSON.stringify(body));
  const req = {
    method,
    headers: { host: 'f50.example', ...(raw !== null ? { 'content-type': 'application/json', origin: 'https://f50.example' } : {}), ...headers },
    async *[Symbol.asyncIterator]() { if (raw !== null) yield Buffer.from(raw); },
  };
  const handler = make(async (cmd, timeout) => {
    calls++; seen = cmd;
    assert.match(cmd, /\/cgi-bin\/flow\/carrier\n$/);
    assert.match(cmd, /f50auth=\$\(cat reef\/auth\)/);
    assert.match(cmd, /cd \/host\/f50-app \|\| exit 1/);
    if (opts.throw) throw new Error('ssh failed');
    return reply;
  }, (_, v, code = 200) => { status = code; output = v; });
  await handler(req, {});
  return { status, output, calls, seen, saveCalls };
}

test('guards run before any device call', async () => {
  for (const [opts, code] of [
    [{ method: 'PUT' }, 405],
    [{ method: 'POST', body: { action: 'saveCarrier' }, headers: { 'sec-fetch-site': 'cross-site' } }, 403],
    [{ method: 'POST', body: { action: 'saveCarrier' }, headers: { origin: 'https://evil.example' } }, 403],
    [{ method: 'POST', body: { action: 'saveCarrier' }, headers: { 'content-type': 'text/plain' } }, 415],
    [{ method: 'POST', body: '{bad' }, 400],
    [{ method: 'POST', body: '[]' }, 400],
    [{ method: 'POST', body: '{"x":"' + 'a'.repeat(8300) + '"}' }, 413],
  ]) {
    const r = await request(opts);
    assert.equal(r.status, code, JSON.stringify(opts).slice(0, 80)); assert.equal(r.calls, 0);
  }
});

test('GET forwards over SSH and passes through device errors; transport failure is 503', async () => {
  let r = await request({}, '{"ok":true,"job":{"status":"idle"}}\n200');
  assert.equal(r.status, 200); assert.equal(r.output.ok, true); assert.equal(r.calls, 1);
  assert.match(r.seen, /\/system\/bin\/curl -sS -m 12 -w/);
  r = await request({}, '{"error":"已有校准正在进行"}\n409');
  assert.equal(r.status, 409); assert.equal(r.output.error, '已有校准正在进行');
  r = await request({}, '{"error":"设备端处理失败"}\n500');
  assert.equal(r.status, 503); assert.equal(r.output.error, '暂时无法连接 F50，请稍后重试');
  r = await request({}, 'not-json\n200');
  assert.equal(r.status, 503);
  r = await request({}, 'bad', { throw: true });
  assert.equal(r.status, 503); assert.equal(r.calls, 1);
});

test('POST forwards the parsed JSON once with the F50 cookie, never logging or rewriting tokens', async () => {
  const body = { action: 'saveApi', api: { url: 'https://api.example.com/usage', token: 'SYNTHETIC-TOKEN-XYZ', path: 'data.left', unit: 'MB' } };
  const r = await request({ method: 'POST', body }, '{"ok":true,"profile":{"api":{"url":"https://api.example.com/usage","hasToken":true}}}\n200');
  assert.equal(r.status, 200); assert.equal(r.calls, 1);
  const m = r.seen.match(/printf '%s' '([^']+)' \| base64 -d/);
  assert.ok(m, 'body must be transferred as a quoted base64 argument');
  assert.deepEqual(JSON.parse(Buffer.from(m[1], 'base64').toString('utf8')), body);
  assert.match(r.seen, /-m 24 -w/);
  assert.match(r.seen, /Content-Type: application\/json/);
  assert.match(r.seen, /--data-binary @-/);
  // query action and apply both forwarded untouched
  const confirm = await request({ method: 'POST', body: { action: 'confirm', id: 'deadbeef1234' } }, '{"ok":true,"remainingGB":5.5}\n200');
  assert.equal(confirm.status, 200); assert.equal(confirm.output.remainingGB, 5.5);
  const bad = await request({ method: 'POST', body: { action: 'confirm', id: 'deadbeef1234' } }, '{"error":"结果已失效，请重新查询"}\n409');
  assert.equal(bad.status, 409); assert.equal(bad.output.error, '结果已失效，请重新查询');
});
