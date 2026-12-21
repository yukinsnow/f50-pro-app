// Run: node --test tests/flow-carrier.test.mjs (default: uses only loopback mock servers and temp files).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const core = path.resolve(here, '../device/flow-core.mjs');
const meterScript = path.resolve(here, '../device/flow-meter.sh');
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'f50-flow-test-'));
const sockPath = path.join(tmpRoot, 'cbn.sock');
let modemSrv, bridgeSrv, cbnSrv;
let modemState = {}, modemFail = false;
const bridgeState = { messages: [], sent: [], mode: 'sent', failList: false };
const cbnState = { mode: 'ok', requests: [] };

const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const tagOf = card => sha(card.toUpperCase()).slice(0, 32);

function sim(iccid, imsi, extra = {}) {
  return { sim_slot: '11', sim_iccid: iccid, iccid: iccid, sim_imsi: imsi, imsi: imsi, modem_main_state: 'modem_init_complete', network_provider: '中国广电', mcc: '460', mnc: '00', ...extra };
}
function readBody(req) {
  return new Promise(r => { const c = []; req.on('data', d => c.push(d)); req.on('end', () => r(Buffer.concat(c).toString('utf8'))); });
}
before(async () => {
  modemSrv = http.createServer((req, res) => {
    if (modemFail) { res.writeHead(503); return res.end('fail'); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(modemState));
  });
  await new Promise(r => modemSrv.listen(0, '127.0.0.1', r));
  bridgeSrv = http.createServer(async (req, res) => {
    const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (req.url === '/sms' && req.method === 'GET') {
      if (bridgeState.failList) return send(503, { ok: false, error: 'down' });
      return send(200, { items: bridgeState.messages.map(m => ({ time: Date.now(), read: true, status: 'received', direction: 'received', ...m })), unread: 0 });
    }
    if (req.url === '/send' && req.method === 'POST') {
      const b = JSON.parse(await readBody(req));
      bridgeState.sent.push(b);
      if (bridgeState.mode === 'sent') return send(200, { ok: true, status: 'sent', message: 'ok' });
      if (bridgeState.mode === 'pending') return send(200, { ok: true, status: 'pending', message: 'pending' });
      if (bridgeState.mode === 'failed') return send(200, { ok: false, status: 'failed', error: '设备拒绝发送短信' });
      if (bridgeState.mode === 'http400') return send(400, { ok: false, error: '发送过于频繁，请稍后再试' });
    }
    send(404, { error: 'not found' });
  });
  await new Promise(r => bridgeSrv.listen(0, '127.0.0.1', r));
  cbnSrv = http.createServer(async (req, res) => {
    const body = await readBody(req);
    cbnState.requests.push({ url: req.url, method: req.method, body });
    if (cbnState.mode === 'closed') return req.socket.destroy();
    const fixture = cbnState.fixture ? cbnState.fixture() : cbnFixture();
    res.writeHead(cbnState.mode === 'status500' ? 500 : 200, { 'Content-Type': 'application/json' });
    res.end(cbnState.mode === 'badjson' ? '{' : JSON.stringify(fixture));
  });
  await new Promise(r => cbnSrv.listen(sockPath, r));
});
after(async () => {
  for (const s of [modemSrv, bridgeSrv, cbnSrv]) { try { await new Promise(r => s.close(r)); } catch {} }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

function cbnFixture(over = {}) {
  const u = { fee: 1234, finBalance: '12.34', flow: 5767168, flowAll: 8388608, flowUserd: 2621440, ...(over.userData || {}) };
  return { ok: true, status: '000000', timestamp: over.timestamp ?? Date.now() - 1000, data: { respCode: '000000', userData: u, sessionId: 'PRIVATE_SESSION' } };
}
function freshD() {
  const d = fs.mkdtempSync(path.join(tmpRoot, 'd-'));
  fs.mkdirSync(path.join(d, 'reef'));
  fs.writeFileSync(path.join(d, 'reef', 'auth'), 'abc123\n');
  return d;
}
function writeMeter(d, { slot = '11', tag, base = 1000, total = 1000, age = 3 } = {}) {
  const now = Math.floor(Date.now() / 1000) - age;
  const s = `I ${tag || '-'}\n` + (tag ? `C ${tag} ${base}\n` : '') + `B boot1\nS ${slot}\nU ${now}\nT ${slot} ${total}\nL sipa_eth0 ${total}\n`;
  fs.writeFileSync(path.join(d, 'flow-meter.state'), s, { mode: 0o600 });
}
function call(d, mode, { method = 'GET', body, cookie = 'f50auth=abc123', extraEnv = {}, headers = {} } = {}) {
  const raw = body === undefined ? '' : (typeof body === 'string' ? body : JSON.stringify(body));
  const env = {
    ...process.env, F50_FLOW_DIR: d,
    F50_MODEM_URL: `http://127.0.0.1:${modemSrv.address().port}/goform/goform_get_cmd_process`,
    F50_BRIDGE_URL: `http://127.0.0.1:${bridgeSrv.address().port}`,
    F50_CBN_SOCK: sockPath, REQUEST_METHOD: method, HTTP_COOKIE: cookie, HTTP_HOST: 'test.local',
    ...extraEnv, ...headers,
  };
  if (raw !== '') {
    env.CONTENT_TYPE = headers.CONTENT_TYPE || 'application/json';
    env.CONTENT_LENGTH = String(Buffer.byteLength(raw));
    env.HTTP_ORIGIN = headers.HTTP_ORIGIN || 'http://test.local';
  }
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [core, mode], { env });
    let stdout = '', stderr = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('timeout ' + mode)); }, 20000);
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    child.on('error', reject);
    child.on('close', () => {
      clearTimeout(timer);
      const i = stdout.indexOf('\r\n\r\n');
      if (i < 0) return reject(new Error('bad CGI output: ' + stdout + stderr));
      const m = /^Status: (\d+)/m.exec(stdout.slice(0, i));
      resolve({ status: m ? Number(m[1]) : 0, body: JSON.parse(stdout.slice(i + 4)), stdout, stderr });
    });
    child.stdin.end(raw);
  });
}
const post = (d, mode, body, opts = {}) => call(d, mode, { method: 'POST', body, ...opts });
function listState(d) {
  const out = { I: null, C: {}, T: {}, S: null, U: null };
  for (const line of fs.readFileSync(path.join(d, 'flow-meter.state'), 'utf8').split('\n')) {
    const t = line.trim().split(/\s+/); if (!t[0]) continue;
    if (t[0] === 'I') out.I = t[1] === '-' ? null : t[1];
    else if (t[0] === 'C') out.C[t[1]] = Number(t[2]);
    else if (t[0] === 'T') out.T[t[1]] = Number(t[2]);
    else if (t[0] === 'S') out.S = t[1];
    else if (t[0] === 'U') out.U = Number(t[1]);
  }
  return out;
}

const ICC_A = '89860000000000000001', ICC_B = '89860300000000000002', ICC_F = '89900000000000000003';

test('CGI guards: auth, origin, content-type, size and unknown actions', async () => {
  const d = freshD(); modemState = sim(ICC_A, '460001234567890'); modemFail = false;
  assert.equal((await call(d, 'carrier', { cookie: '' })).status, 401);
  assert.equal((await post(d, 'carrier', { action: 'saveCarrier', carrier: 'cmcc' }, { headers: { HTTP_SEC_FETCH_SITE: 'cross-site' } })).status, 403);
  assert.equal((await post(d, 'carrier', '{}', { headers: { CONTENT_TYPE: 'text/plain' } })).status, 415);
  assert.equal((await post(d, 'carrier', '{"x":"' + 'a'.repeat(9000) + '"}' )).status, 413);
  assert.equal((await post(d, 'carrier', { action: 'bogus' })).status, 400);
  assert.equal((await post(d, 'carrier', { action: 'saveCarrier', carrier: 'mars' })).status, 400);
  const r = await call(d, 'carrier');
  assert.equal(r.status, 200);
  assert.equal(r.body.sim.detected, 'cmcc');
  assert.equal(r.body.sim.detectedName, '中国移动');
  assert.equal(r.body.sim.plmn, '46000');
  assert.equal(r.body.profile.carrier, 'auto');
  assert.equal(r.body.profile.effectiveCarrier, 'cmcc');
  assert.equal(r.body.profile.sms.number, '10086');
  assert.equal(r.body.profile.sms.command, 'CXLL');
  assert.equal(r.body.profile.api, null);
  assert.equal(r.body.presets.find(p => p.code === 'cbn').command, '');
  assert.equal(r.body.job.status, 'idle');
  // Sim read failure is a UI-visible error, not a crash.
  modemFail = true;
  const bad = await call(d, 'carrier');
  assert.equal(bad.status, 200); assert.equal(bad.body.sim.present, false); assert.equal(bad.body.sim.error, '暂时无法读取 SIM 卡信息');
  modemFail = false;
});

test('Detect from home IMSI, keep profiles per card, allow manual override and unknown/foreign SIMs', async () => {
  const d = freshD();
  modemState = sim(ICC_A, '460001234567890'); // network_provider says 广电 on purpose: must not affect detection
  assert.equal((await post(d, 'carrier', { action: 'saveCarrier', carrier: 'cucc' })).status, 200);
  let r = await call(d, 'carrier');
  assert.equal(r.body.profile.carrier, 'cucc'); assert.equal(r.body.profile.effectiveCarrier, 'cucc');
  assert.equal(r.body.profile.sms.number, '10010'); assert.equal(r.body.profile.sms.command, 'CXLL');
  assert.equal((await post(d, 'carrier', { action: 'saveSms', number: '10010', command: 'CXLL', keyword: '剩余' })).status, 200);
  r = await call(d, 'carrier'); assert.equal(r.body.profile.sms.keyword, '剩余'); assert.equal(r.body.profile.sms.isCustom, true);

  modemState = sim(ICC_B, '460111234567890');
  r = await call(d, 'carrier');
  assert.equal(r.body.sim.detected, 'ctcc'); assert.equal(r.body.profile.carrier, 'auto');
  assert.equal(r.body.profile.effectiveCarrier, 'ctcc'); assert.equal(r.body.profile.sms.number, '10001'); assert.equal(r.body.profile.sms.command, '108'); assert.equal(r.body.profile.sms.isCustom, false);
  assert.equal((await post(d, 'carrier', { action: 'saveCarrier', carrier: 'custom' })).status, 200);
  r = await call(d, 'carrier'); assert.equal(r.body.profile.effectiveCarrier, 'custom'); assert.equal(r.body.profile.sms.number, '');
  assert.equal((await post(d, 'carrier', { action: 'saveSms', number: '10010', command: 'CXLL' })).status, 200);
  r = await call(d, 'carrier'); assert.equal(r.body.profile.effectiveCarrier, 'custom'); assert.equal(r.body.profile.sms.number, '10010');

  modemState = sim(ICC_A, '460001234567890');
  r = await call(d, 'carrier');
  assert.equal(r.body.profile.effectiveCarrier, 'cucc'); assert.equal(r.body.profile.sms.keyword, '剩余');

  modemState = sim('', ''); // no card
  r = await call(d, 'carrier'); assert.equal(r.body.sim.present, false); assert.equal(r.body.sim.detected, null);
  assert.equal((await post(d, 'carrier', { action: 'smsStart', number: '10086', command: 'CXLL' })).status, 409);

  modemState = sim(ICC_F, '404001234567890'); // foreign MCC
  r = await call(d, 'carrier');
  assert.equal(r.body.sim.detected, 'custom'); assert.equal(r.body.sim.detectedName, '其他 / 境外运营商'); assert.equal(r.body.profile.sms.command, '');
  assert.equal((await post(d, 'carrier', { action: 'saveSms', number: '+447700900123', command: 'BAL', keyword: 'data left' })).status, 200);
  r = await call(d, 'carrier'); assert.equal(r.body.profile.sms.number, '+447700900123'); assert.equal(r.body.profile.sms.keyword, 'data left');

  modemState = sim(ICC_F, '460991234567890'); // unknown Chinese MNC
  r = await call(d, 'carrier'); assert.equal(r.body.sim.detected, null); assert.equal(r.body.profile.effectiveCarrier, null);
  assert.equal((await post(d, 'carrier', { action: 'saveCarrier', carrier: 'cmcc' })).status, 200);
  r = await call(d, 'carrier'); assert.equal(r.body.profile.effectiveCarrier, 'cmcc'); assert.equal(r.body.profile.sms.command, 'CXLL');
});

test('SMS: sends once, reads only fresh replies from the target, previews then saves with the card counter', async () => {
  const d = freshD(); const ICC = ICC_A, tag = tagOf(ICC);
  modemState = sim(ICC, '460001234567890'); writeMeter(d, { slot: '11', tag, base: 5000, total: 5000 });
  bridgeState.messages = [{ id: 10, from: '10086', body: '剩余通用流量 50GB', time: Date.now() - 100000 }];
  bridgeState.sent = []; bridgeState.mode = 'sent'; bridgeState.failList = false;
  const flowFile = path.join(d, 'flow.json');

  let r = await post(d, 'carrier', { action: 'smsStart', number: '10086', command: 'CXLL', keyword: '' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.job.status, 'waiting'); assert.equal(bridgeState.sent.length, 1);
  assert.equal(bridgeState.sent[0].number, '10086'); assert.equal(bridgeState.sent[0].content, 'CXLL'); assert.match(bridgeState.sent[0].requestId, /^flow-/);
  assert.equal(fs.existsSync(flowFile), false, 'sending must not change flow.json');
  assert.equal((await post(d, 'carrier', { action: 'smsStart', number: '10086', command: 'CXLL' })).status, 409, 'busy job blocks a second send');
  assert.equal(bridgeState.sent.length, 1);

  r = await post(d, 'carrier', { action: 'smsPoll' });
  assert.equal(r.body.job.status, 'waiting'); assert.equal(fs.existsSync(flowFile), false);
  bridgeState.messages.push({ id: 11, from: '10086', body: '本月国内通用流量剩余 5.5GB，已用 2.5GB。', time: Date.now() });
  bridgeState.messages.push({ id: 12, from: '10087', body: '剩余 9GB', time: Date.now() });
  r = await post(d, 'carrier', { action: 'smsPoll' });
  assert.equal(r.body.job.status, 'preview'); assert.equal(r.body.job.candidate.remainingGB, 5.5);
  assert.equal(r.body.job.candidate.source, 'carrierSms'); assert.equal(r.body.job.candidate.carrier, 'cmcc'); assert.equal(r.body.job.candidate.forCurrentSim, true);
  assert.match(r.body.job.candidate.reply, /5\.5GB/);
  assert.equal(fs.existsSync(flowFile), false, 'preview must not write');
  const badId = await post(d, 'carrier', { action: 'confirm', id: 'deadbeefdeadbeef' });
  assert.equal(badId.status, 409); assert.equal(fs.existsSync(flowFile), false);
  r = await post(d, 'carrier', { action: 'confirm', id: r.body.job.candidate.id });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.ok, true); assert.equal(r.body.remainingGB, 5.5); assert.equal(r.body.source, 'carrierSms'); assert.equal(r.body.carrier, 'cmcc');
  assert.equal(r.body.meterTag, tag); assert.equal(r.body.meterBase, 5000); assert.equal(r.body.meterSlot, '11');
  assert.equal(fs.existsSync(flowFile), true); assert.equal(fs.statSync(flowFile).mode & 0o777, 0o600);
  assert.equal(r.body.balanceYuan, undefined);
  const saved = JSON.parse(fs.readFileSync(flowFile, 'utf8')); assert.equal(saved.remainingGB, 5.5); assert.equal(saved.meterTag, tag);
  assert.equal((await post(d, 'carrier', { action: 'confirm', id: r.body.id || 'deadbeefdeadbeef' })).status, 409);
  assert.equal(JSON.parse(fs.readFileSync(flowFile, 'utf8')).remainingGB, 5.5);
  assert.equal(bridgeState.sent.length, 1);

  // Live usage since calibration uses the per-card counter, not the old per-slot total.
  writeMeter(d, { slot: '11', tag, base: 5000 + 512 * 1048576, total: 999999 });
  let list = await call(d, 'list');
  assert.equal(list.status, 200); assert.equal(list.body.sinceUsedMB, 512); assert.equal(list.body.liveRemainingGB, 5);
  assert.equal(list.body.meter.tagMatch, true);

  // A changed card pauses automatic deduction, never subtracts the other card's bytes.
  const other = tagOf(ICC_B);
  writeMeter(d, { slot: '11', tag: other, base: 777, total: 777 });
  list = await call(d, 'list');
  assert.equal(list.body.meter.tagMatch, false); assert.equal(list.body.liveRemainingGB, undefined); assert.equal(list.body.remainingGB, 5.5);

  // Failure reply: no auto-save; custom keyword path still works.
  writeMeter(d, { slot: '11', tag, base: 5000, total: 5000 });
  const before = fs.readFileSync(flowFile, 'utf8');
  bridgeState.messages.push({ id: 13, from: '10086', body: '您好', time: Date.now() });
  r = await post(d, 'carrier', { action: 'smsStart', number: '10086', command: 'CXLL', keyword: 'باقي' });
  assert.equal(r.body.job.status, 'waiting');
  bridgeState.messages.push({ id: 14, from: '10086', body: '抱歉，指令错误，请回复 CXLL 重新查询。', time: Date.now() });
  r = await post(d, 'carrier', { action: 'smsPoll' });
  assert.equal(r.body.job.status, 'failed'); assert.ok(r.body.job.error); assert.match(r.body.job.reply, /指令错误/);
  assert.equal(fs.readFileSync(flowFile, 'utf8'), before);
  assert.equal(bridgeState.sent.length, 2);

  // Custom keyword is sent to the parser; only a new matching reply can preview.
  modemState = sim(ICC_F, '404001234567890'); writeMeter(d, { slot: '11', tag: tagOf(ICC_F), base: 5000, total: 5000 });
  r = await post(d, 'carrier', { action: 'smsStart', number: '+447700900123', command: 'BAL', keyword: 'باقي' });
  assert.equal(r.body.job.status, 'waiting');
  bridgeState.messages.push({ id: 15, from: '447700900123', body: 'باقي 2,5GB', time: Date.now() });
  r = await post(d, 'carrier', { action: 'smsPoll' });
  assert.equal(r.body.job.status, 'preview'); assert.equal(r.body.job.candidate.remainingGB, 2.5); assert.equal(r.body.job.candidate.carrier, 'custom');
  // Swap the SIM between preview and confirmation: old preview cannot be saved.
  modemState = sim(ICC_B, '460111234567890'); writeMeter(d, { slot: '11', tag: other, base: 100, total: 100 });
  r = await post(d, 'carrier', { action: 'confirm', id: r.body.job.candidate.id });
  assert.equal(r.status, 409); assert.equal(fs.readFileSync(flowFile, 'utf8'), before);
  r = await call(d, 'carrier'); assert.equal(r.body.job.candidate.forCurrentSim, false);
  assert.equal((await post(d, 'carrier', { action: 'cancel' })).status, 200);
  r = await call(d, 'carrier'); assert.equal(r.body.job.status, 'idle');

  // Expired preview cannot be confirmed.
  modemState = sim(ICC, '460001234567890'); writeMeter(d, { slot: '11', tag, base: 5000, total: 5000 });
  r = await post(d, 'carrier', { action: 'smsStart', number: '10086', command: 'CXLL' });
  bridgeState.messages.push({ id: 16, from: '10086', body: '通用流量剩余 4GB', time: Date.now() });
  r = await post(d, 'carrier', { action: 'smsPoll' }); assert.equal(r.body.job.status, 'preview');
  const jobPath = path.join(d, 'flow-carrier-job.json');
  const job = JSON.parse(fs.readFileSync(jobPath, 'utf8')); job.candidate.expiresAt = Date.now() - 1; fs.writeFileSync(jobPath, JSON.stringify(job));
  assert.equal((await post(d, 'carrier', { action: 'confirm', id: job.candidate.id })).status, 409);
  assert.equal(fs.readFileSync(flowFile, 'utf8'), before);
  // Waiting expiry marks the job expired without resending.
  assert.equal((await post(d, 'carrier', { action: 'cancel' })).status, 200);
  r = await post(d, 'carrier', { action: 'smsStart', number: '10086', command: 'CXLL' });
  const sendsAfterStart = bridgeState.sent.length;
  const job2 = JSON.parse(fs.readFileSync(jobPath, 'utf8')); job2.expireAt = Date.now() - 1; fs.writeFileSync(jobPath, JSON.stringify(job2));
  r = await post(d, 'carrier', { action: 'smsPoll' });
  assert.equal(r.body.job.status, 'expired'); assert.equal(bridgeState.sent.length, sendsAfterStart);
  assert.equal(fs.readFileSync(flowFile, 'utf8'), before);
});

test('SMS transport ambiguity and device errors are reported, never retried automatically', async () => {
  const d = freshD(); const tag = tagOf(ICC_A);
  modemState = sim(ICC_A, '460001234567890'); writeMeter(d, { slot: '11', tag, base: 10, total: 10 });
  bridgeState.messages = []; bridgeState.sent = []; bridgeState.failList = false;
  bridgeState.mode = 'failed';
  let r = await post(d, 'carrier', { action: 'smsStart', number: '10086', command: 'CXLL' });
  assert.equal(r.body.job.status, 'failed'); assert.match(r.body.job.error, /拒绝发送/); assert.equal(bridgeState.sent.length, 1);
  bridgeState.mode = 'http400';
  r = await post(d, 'carrier', { action: 'smsStart', number: '10086', command: 'CXLL' });
  assert.equal(r.body.job.status, 'failed'); assert.match(r.body.job.error, /频繁/); assert.equal(bridgeState.sent.length, 2);
  bridgeState.mode = 'sent';
  assert.equal((await post(d, 'carrier', { action: 'smsStart', number: '10086', command: '' })).status, 400);
  assert.equal((await post(d, 'carrier', { action: 'smsStart', number: 'http://x', command: 'CXLL' })).status, 400);
  bridgeState.failList = true;
  assert.equal((await post(d, 'carrier', { action: 'smsStart', number: '10086', command: 'CXLL' })).status, 502);
  assert.equal(bridgeState.sent.length, 2, 'inbox failure must abort before sending');
  bridgeState.failList = false;
  r = await post(d, 'carrier', { action: 'smsStart', number: '10086', command: 'CXLL' });
  assert.equal(r.body.job.status, 'waiting');
  bridgeState.failList = true;
  assert.equal((await post(d, 'carrier', { action: 'smsPoll' })).status, 503);
  bridgeState.failList = false;
  assert.equal((await post(d, 'carrier', { action: 'cancel' })).status, 200);
  assert.equal(fs.existsSync(path.join(d, 'flow.json')), false);
});

test('Custom HTTPS API: secret never echoed, preview/confirm, api errors fail closed, SIM swap blocked', async () => {
  const d = freshD(); const tag = tagOf(ICC_A);
  modemState = sim(ICC_A, '460001234567890'); writeMeter(d, { slot: '11', tag, base: 1000, total: 1000 });
  let r = await post(d, 'carrier', { action: 'apiQuery' });
  assert.equal(r.status, 400); assert.match(r.body.error, /尚未配置/);
  r = await post(d, 'carrier', { action: 'saveApi', api: { url: 'http://api.example.com/usage', auth: 'none', path: 'data.remaining', unit: 'GB' } });
  assert.equal(r.status, 400);
  const token = 'SECRET-TOKEN-9xyz';
  r = await post(d, 'carrier', { action: 'saveApi', api: { url: 'https://api.example.com/usage', method: 'GET', auth: 'bearer', token, path: 'data.remaining', unit: 'GB' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  let snap = await call(d, 'carrier');
  assert.equal(snap.body.profile.api.url, 'https://api.example.com/usage'); assert.equal(snap.body.profile.api.hasToken, true);
  assert.ok(!snap.stdout.includes(token), 'token leaked in snapshot');
  const settingsFile = path.join(d, 'flow-carrier.json');
  assert.equal(fs.statSync(settingsFile).mode & 0o777, 0o600); assert.ok(fs.readFileSync(settingsFile, 'utf8').includes(token));
  // Empty token on the same url/auth keeps the stored key.
  assert.equal((await post(d, 'carrier', { action: 'saveApi', api: { url: 'https://api.example.com/usage', method: 'GET', auth: 'bearer', token: '', path: 'data.remaining', unit: 'GB' } })).status, 200);
  assert.ok(!(await call(d, 'carrier')).stdout.includes(token));
  // Changing host with empty token must not reuse the old key.
  r = await post(d, 'carrier', { action: 'saveApi', api: { url: 'https://other.example.com/usage', method: 'GET', auth: 'bearer', token: '', path: 'data.remaining', unit: 'GB' } });
  assert.equal(r.status, 400); assert.match(r.body.error, /密钥/);
  // Restore original config with stored token (still empty preserves it).
  assert.equal((await post(d, 'carrier', { action: 'saveApi', api: { url: 'https://api.example.com/usage', method: 'GET', auth: 'bearer', token: '', path: 'data.remaining', unit: 'GB' } })).status, 200);

  const mockOk = path.join(tmpRoot, 'mock-ok.mjs');
  fs.writeFileSync(mockOk, "export async function queryApi(config){ if (config.path === 'fail.no') throw new Error('接口请求超时'); return { remainingGB: 7.25, balanceYuan: 3.5 }; }\n");
  const mockFail = path.join(tmpRoot, 'mock-fail.mjs');
  fs.writeFileSync(mockFail, "export async function queryApi(){ throw new Error('接口连接失败，请检查网络和 HTTPS 证书'); }\n");
  const flowFile = path.join(d, 'flow.json');

  r = await post(d, 'carrier', { action: 'apiQuery' }, { extraEnv: { F50_FLOW_HTTPS_MODULE: mockOk } });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.job.status, 'preview');
  assert.equal(r.body.job.candidate.remainingGB, 7.25); assert.equal(r.body.job.candidate.balanceYuan, 3.5); assert.equal(r.body.job.candidate.source, 'carrierApi');
  assert.equal(fs.existsSync(flowFile), false);
  assert.equal((await post(d, 'carrier', { action: 'apiQuery' }, { extraEnv: { F50_FLOW_HTTPS_MODULE: mockOk } })).status, 409);
  r = await post(d, 'carrier', { action: 'confirm', id: r.body.job.candidate.id });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.source, 'carrierApi'); assert.equal(r.body.remainingGB, 7.25); assert.equal(r.body.balanceYuan, 3.5);
  assert.equal(r.body.carrier, 'cmcc'); assert.equal(r.body.meterTag, tag); assert.equal(r.body.meterBase, 1000);
  const saved = fs.readFileSync(flowFile, 'utf8');

  // API error: 502 and no changes.
  r = await post(d, 'carrier', { action: 'apiQuery' }, { extraEnv: { F50_FLOW_HTTPS_MODULE: mockFail } });
  assert.equal(r.status, 502); assert.match(r.body.error, /接口连接失败/); assert.equal(fs.readFileSync(flowFile, 'utf8'), saved);
  // SIM swap after preview blocks confirmation.
  r = await post(d, 'carrier', { action: 'apiQuery' }, { extraEnv: { F50_FLOW_HTTPS_MODULE: mockOk } });
  assert.equal(r.body.job.status, 'preview');
  modemState = sim(ICC_B, '460111234567890'); writeMeter(d, { slot: '11', tag: tagOf(ICC_B), base: 50, total: 50 });
  assert.equal((await post(d, 'carrier', { action: 'confirm', id: r.body.job.candidate.id })).status, 409);
  assert.equal(fs.readFileSync(flowFile, 'utf8'), saved);
  // Cancel is allowed; then clearing API works.
  assert.equal((await post(d, 'carrier', { action: 'cancel' })).status, 200);
  assert.equal((await post(d, 'carrier', { action: 'saveApi', api: null })).status, 200);
  assert.equal((await call(d, 'carrier')).body.profile.api, null);
});

test('Old manual modes and CBN import interface remain compatible; metering binds to the current SIM', async () => {
  const d = freshD(); const tag = tagOf(ICC_A);
  modemState = sim(ICC_A, '460001234567890'); writeMeter(d, { slot: '11', tag, base: 2000, total: 2000, age: 4 });
  let r = await post(d, 'list', { remainingGB: 4, balanceYuan: 0 });
  assert.equal(r.status, 200); assert.equal(r.body.source, 'carrierManual'); assert.equal(r.body.remainingGB, 4); assert.equal(r.body.balanceYuan, 0);
  assert.equal(fs.statSync(path.join(d, 'flow.json')).mode & 0o777, 0o600);
  r = await post(d, 'list', { remainingGB: 3 });
  assert.equal(r.body.balanceYuan, 0, 'omitted balance keeps the existing one');
  assert.equal((await post(d, 'list', { remainingGB: -1 })).status, 400);
  assert.equal((await post(d, 'list', { usedMB: 256, totalGB: 8, resetDay: 1 })).status, 200);
  assert.equal(r.status, 200);
  r = await post(d, 'list', { usedMB: 256, totalGB: 8, resetDay: 1 });
  assert.equal(r.body.source, 'manual'); assert.equal(r.body.usedMB, 256); assert.equal(r.body.totalGB, 8);
  r = await call(d, 'list');
  assert.equal(r.body.usedMB, 256); assert.equal(r.body.liveRemainingGB, undefined);
  assert.equal((await post(d, 'list', { usedMB: 1, totalGB: 8, resetDay: 29 })).status, 400);
  assert.equal((await post(d, 'list', { usedMB: '1', totalGB: 8, resetDay: 1 })).status, 400);

  // Legacy cbnManual record without meterTag still uses legacy per-slot totals.
  fs.writeFileSync(path.join(d, 'flow.json'), JSON.stringify({ source: 'cbnManual', remainingGB: 9, balanceYuan: 4, meterSlot: '11', meterBase: 1000, at: 1 }));
  writeMeter(d, { slot: '11', tag, base: 999999, total: 1000 + 512 * 1048576, age: 4 });
  r = await call(d, 'list');
  assert.equal(r.body.remainingGB, 9); assert.equal(r.body.sinceUsedMB, 512); assert.equal(r.body.liveRemainingGB, 8.5);

  // CBN query over the private socket and import.
  cbnState.mode = 'ok'; cbnState.requests = [];
  writeMeter(d, { slot: '11', tag, base: 2048, total: 2048, age: 4 });
  fs.writeFileSync(path.join(d, 'flow.json'), JSON.stringify({ source: 'carrierManual', remainingGB: 9, balanceYuan: 4, meterSlot: '11', meterBase: 0, at: 1 }));
  r = await post(d, 'cbn', { action: 'query' });
  assert.equal(r.status, 200); assert.equal(r.body.ok, true); assert.deepEqual(Object.keys(r.body).sort(), ['data', 'ok', 'status', 'timestamp']);
  assert.equal(r.body.data.userData.flow, 5767168); assert.ok(!r.stdout.includes('PRIVATE_SESSION'));
  assert.deepEqual(cbnState.requests, [{ url: '/contact-web/api/busi/qryUserInfo', method: 'POST', body: '{}' }]);
  assert.equal((await call(d, 'cbn')).status, 405);
  const missingSock = await post(d, 'cbn', { action: 'query' }, { extraEnv: { F50_CBN_SOCK: path.join(tmpRoot, 'missing.sock') } });
  assert.equal(missingSock.status, 503); assert.match(missingSock.body.error, /授权客户端/);
  // Socket errors and bad upstream values.
  cbnState.mode = 'badjson'; assert.equal((await post(d, 'cbn', { action: 'query' })).status, 502);
  cbnState.mode = 'status500'; assert.equal((await post(d, 'cbn', { action: 'query' })).status, 502);
  cbnState.mode = 'ok';
  const badShape = cbnFixture(); badShape.data.sessionId = 'PRIVATE'; assert.equal((await post(d, 'cbn', badShape)).status, 400);
  const clean = f => { const x = structuredClone(f); delete x.data.sessionId; return x; };
  const badValue = clean(cbnFixture()); badValue.data.userData.fee = 1235; assert.equal((await post(d, 'cbn', badValue)).status, 422);
  const stale = clean(cbnFixture({ timestamp: 1 })); assert.equal((await post(d, 'cbn', stale)).status, 422);
  const valid = clean(cbnFixture());
  r = await post(d, 'cbn', valid);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.source, 'cbnApi'); assert.equal(r.body.carrier, 'cbn'); assert.equal(r.body.remainingGB, 5.5); assert.equal(r.body.balanceYuan, 12.34);
  assert.equal(r.body.totalGB, 8); assert.equal(r.body.usedMB, 2560); assert.equal(r.body.meterTag, tag); assert.equal(r.body.meterBase, 2048); assert.equal(r.body.meterSlot, '11');
  assert.equal(fs.statSync(path.join(d, 'flow.json')).mode & 0o777, 0o600);
  const once = fs.readFileSync(path.join(d, 'flow.json'), 'utf8');
  assert.equal((await post(d, 'cbn', clean(cbnFixture()))).status, 409); // identical timestamp is not newer
  assert.equal(fs.readFileSync(path.join(d, 'flow.json'), 'utf8'), once);

  // A CBN import cannot overwrite while an SMS calibration is waiting.
  bridgeState.messages = []; bridgeState.sent = []; bridgeState.mode = 'sent'; bridgeState.failList = false;
  writeMeter(d, { slot: '11', tag, base: 3000, total: 3000, age: 4 });
  assert.equal((await post(d, 'carrier', { action: 'smsStart', number: '10086', command: 'CXLL' })).body.job.status, 'waiting');
  const fresh = clean(cbnFixture({ timestamp: Date.now() + 5000 }));
  const blocked = await post(d, 'cbn', fresh);
  assert.equal(blocked.status, 409); assert.equal(fs.readFileSync(path.join(d, 'flow.json'), 'utf8'), once);
  await post(d, 'carrier', { action: 'cancel' });
});

test('Meter script: same-slot SIM swap never charges the new card; migration and legacy totals preserved', () => {
  const jq = spawnSync('sh', ['-c', 'command -v jq'], { encoding: 'utf8' }).stdout.trim();
  const shaBin = spawnSync('sh', ['-c', 'command -v sha256sum'], { encoding: 'utf8' }).stdout.trim();
  const d = fs.mkdtempSync(path.join(tmpRoot, 'm-'));
  fs.symlinkSync(jq, path.join(d, 'jq'));
  const fakeCurl = path.join(d, 'curl.sh');
  fs.writeFileSync(fakeCurl, '#!/bin/sh\ncat "$FIXTURE"\n', { mode: 0o755 });
  const fixture = path.join(d, 'modem.json'), netdev = path.join(d, 'netdev');
  const run = () => {
    const r = spawnSync('sh', [meterScript, 'once'], { encoding: 'utf8', env: { ...process.env, FIXTURE: fixture, F50_FLOW_DIR: d, F50_METER_CURL: fakeCurl, F50_METER_NETDEV: netdev, F50_METER_SHA: shaBin } });
    assert.equal(r.status, 0, r.stderr);
  };
  const setModem = (iccid, imsi) => fs.writeFileSync(fixture, JSON.stringify({ sim_slot: '11', sim_iccid: iccid, iccid: '', sim_imsi: imsi, imsi: '', modem_main_state: 'modem_init_complete' }));
  const setNet = bytes => fs.writeFileSync(netdev, `Inter-|   Receive                                                |  Transmit\n face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed\n  eth0: 999 0 0 0 0 0 0 0 9 0 0 0 0 0 0 0\n  sipa_eth0: ${bytes} 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0\n`);
  const tagA = tagOf(ICC_A), tagB = tagOf(ICC_B);
  const bootId = fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
  // Production already has a legacy state (T/L, no I/C). Migrate from that exact shape.
  fs.writeFileSync(path.join(d, 'flow-meter.state'), `B ${bootId}\nS 11\nU ${Math.floor(Date.now() / 1000) - 5}\nT 11 0\nL sipa_eth0 0\n`, { mode: 0o644 });
  setModem(ICC_A, '');
  setNet(1000); run();
  let s = listState(d); assert.equal(s.I, tagA); assert.equal(s.C[tagA], 1000); assert.equal(s.T['11'], 1000);
  assert.equal(fs.statSync(path.join(d, 'flow-meter.state')).mode & 0o777, 0o600, 'new private state');
  setNet(2500); run(); s = listState(d); assert.equal(s.C[tagA], 2500); assert.equal(s.T['11'], 2500);
  setModem(ICC_B, ''); setNet(3000); run(); s = listState(d);
  assert.equal(s.I, tagB); assert.equal(s.C[tagB], 0); assert.equal(s.C[tagA], 2500); assert.equal(s.T['11'], 3000, 'legacy counter still counts the slot');
  setNet(4000); run(); s = listState(d); assert.equal(s.C[tagB], 1000); assert.equal(s.C[tagA], 2500);
  setModem(ICC_A, ''); setNet(5000); run(); s = listState(d); assert.equal(s.I, tagA); assert.equal(s.C[tagA], 2500, 'swap interval not attributed');
  setNet(6000); run(); s = listState(d); assert.equal(s.C[tagA], 3500); assert.equal(s.C[tagB], 1000);
  setModem('', ''); setNet(6500); run(); s = listState(d); assert.equal(s.I, null); assert.equal(s.C[tagA], 3500);
  setModem(ICC_A, ''); setNet(7000); run(); s = listState(d); assert.equal(s.C[tagA], 3500, 'unknown interval not attributed');
  setNet(7500); run(); s = listState(d); assert.equal(s.C[tagA], 4000);
  const text = fs.readFileSync(path.join(d, 'flow-meter.state'), 'utf8');
  assert.ok(!text.includes(ICC_A) && !text.includes(ICC_B), 'raw card identifiers must not be stored');

  // Migration of a legacy state (no I/C lines): adopt the legacy slot total once.
  const d2 = fs.mkdtempSync(path.join(tmpRoot, 'm2-'));
  fs.symlinkSync(jq, path.join(d2, 'jq'));
  const now = Math.floor(Date.now() / 1000);
  fs.writeFileSync(path.join(d2, 'flow-meter.state'), `B ${bootId}\nS 11\nU ${now}\nT 11 5000\nL sipa_eth0 5000\n`);
  setNet(5500);
  const r2 = spawnSync('sh', [meterScript, 'once'], { encoding: 'utf8', env: { ...process.env, FIXTURE: fixture, F50_FLOW_DIR: d2, F50_METER_CURL: fakeCurl, F50_METER_NETDEV: netdev, F50_METER_SHA: shaBin } });
  assert.equal(r2.status, 0, r2.stderr);
  s = listState(d2); assert.equal(s.I, tagA); assert.equal(s.C[tagA], 5500); assert.equal(s.T['11'], 5500);
});
