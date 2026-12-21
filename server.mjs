import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const webpush = require('web-push');
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const APP = path.dirname(ROOT);
const PORT = Number(process.env.PORT || 8090);
const TERM_PORT = Number(process.env.TERM_PORT || 7699);
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

const SSH_KEY = process.env.F50_SSH_KEY || path.join(process.env.HOME || '/root', '.ssh', 'f50_access');
const SSH_ARGS = [
  '-i', SSH_KEY,
  '-p', String(process.env.F50_SSH_PORT || 2222),
  '-o', 'BatchMode=yes',
  '-o', 'ConnectTimeout=4',
  '-o', 'StrictHostKeyChecking=accept-new',
  '-o', 'ServerAliveInterval=10',
  '-o', 'ControlMaster=auto',
  '-o', 'ControlPath=/tmp/f50-ssh-%C',
  '-o', 'ControlPersist=120',
  (process.env.F50_SSH_USER || 'root') + '@127.0.0.1',
  'sh -s'
];

let cache = null, cacheAt = 0, inflight = null;

// 设备 SSH 单连接语义：所有命令串行执行，避免互相阻塞
let sshChain = Promise.resolve();
function sshExec(script, timeoutMs = 12000) {
  const run = () => new Promise((resolve, reject) => {
    const p = spawn('ssh', SSH_ARGS);
    let out = '', err = '';
    const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} reject(new Error('timeout')); }, timeoutMs);
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; });
    p.on('error', e => { clearTimeout(timer); reject(e); });
    p.on('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error('ssh ' + code + ' ' + err.slice(0, 100)));
    });
    p.stdin.end(script);
  });
  const next = sshChain.then(run, run);
  sshChain = next.catch(() => {});
  return next;
}

function androidExec(cmd, timeoutMs = 12000) {
  const b64 = Buffer.from(String(cmd) + '\n').toString('base64');
  const script = 'echo ' + b64 + ' | base64 -d | /proc/1/root/data/user/0/com.minikano.f50_sms/files/socat - UNIX-CONNECT:/proc/1/root/data/user/0/com.minikano.f50_sms/files/kano_root_shell.sock\n';
  return sshExec(script, timeoutMs);
}

function collectDevice() {
  return new Promise((resolve, reject) => {
    const script = fs.readFileSync(path.join(APP, 'collect.sh'), 'utf8');
    const p = spawn('ssh', SSH_ARGS);
    let out = '', err = '';
    const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, 12000);
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; });
    p.on('error', e => { clearTimeout(timer); reject(e); });
    p.on('close', code => {
      clearTimeout(timer);
      if (code === 0 && out.includes('__END__')) resolve(out);
      else reject(new Error('ssh exit ' + code + ' ' + err.slice(0, 120)));
    });
    p.stdin.end(script);
  });
}

function parseKV(text) {
  const m = {};
  for (const line of text.split('\n')) {
    const i = line.indexOf('=');
    if (i > 0) m[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return m;
}

function pickLast(v) {
  if (!v) return '';
  const parts = String(v).replace(/^\[|\]$/g, '').split(',');
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i].trim();
    if (p && p !== 'Unknown') return p;
  }
  return '';
}

let prevNet = null, prevNetAt = 0;

function buildStatus(kv) {
  const parts = String(kv.NET || '').trim().split(/\s+/).map(Number);
  const rx = parts[0] || 0, tx = parts[1] || 0;
  const nowMs = Date.now();
  let up = 0, down = 0;
  if (prevNet && nowMs > prevNetAt) {
    const dt = (nowMs - prevNetAt) / 1000;
    up = Math.max(0, (rx - prevNet.rx) / 1024 / dt);
    down = Math.max(0, (tx - prevNet.tx) / 1024 / dt);
  }
  prevNet = { rx, tx };
  prevNetAt = nowMs;
  const totalMB = (rx + tx) / 1048576;

  let storage = '—', storagePct = 0;
  const st = String(kv.STORAGE || '').trim().split(/\s+/).map(Number);
  if (st.length >= 2 && st[0] > 0) {
    const totalGB = st[0] / 1048576;
    const freeGB = st[1] / 1048576;
    storage = (totalGB - freeGB).toFixed(2) + 'GB/' + Math.round(totalGB) + 'GB';
    storagePct = Math.round((totalGB - freeGB) / totalGB * 100);
  }

  let nt = pickLast(kv.NTTYPE);
  nt = { NR_SA: '5G', NR_NSA: '5G', LTE: '4G', UMTS: '3G', HSDPA: '3G', HSPA: '3G' }[nt] || nt || '5G';

  const carrier = pickLast(kv.CARRIER) || '无服务';
  const simLoaded = pickLast(kv.SIMSTATE) === 'LOADED';

  return {
    carrier,
    netType: nt,
    netState: '网络正常',
    up: Math.round(up * 10) / 10,
    down: Math.round(down * 10) / 10,
    flowUsed: totalMB.toFixed(2) + ' MB',
    flowPct: Math.min(100, Math.round(totalMB / 10240 * 100)),
    sim: simLoaded ? 'eSIM / 卡 2' : '插拔卡 1',
    clients: Number(kv.CLIENTS || 0),
    storage,
    storagePct,
    version: kv.VERSION || 'F50Pro',
    sms: '无未读短信',
    esim: kv.ESIM === 'ready' ? 'eSIM 卡已识别' : '未加载 eSIM 配置',
    clash: kv.MIHOMO === '200' ? 'Mihomo 运行中' : 'Mihomo 未运行',
    battery: Number(kv.BATT || 0),
    uptime: Math.floor(Number(kv.UPTIME || 0) / 86400) + ' 天',
    ssid: 'F50-Demo'
  };
}

// Loopback-only device bridge; serialize SSH and pass user input as base64 data, never shell code.
async function smsBridge(endpoint, method = 'GET', body) {
  const b64 = body ? Buffer.from(JSON.stringify(body)).toString('base64') : '';
  const cmd = (b64 ? "printf '%s' '" + b64 + "' | base64 -d | " : '') +
    "/system/bin/curl -sS -m 28 -X " + method + " -H 'Content-Type: application/json' " +
    (b64 ? '--data-binary @- ' : '') + "'http://127.0.0.1:8091" + endpoint + "'";
  const out = await sshExec(cmd, 32000);
  try { return JSON.parse(out); } catch { throw new Error('短信服务未就绪或响应无效'); }
}
// ---------- eSIM 配置管理（切换 / 下载 / 删除，复用高级后台 manager.sh 引擎） ----------
// ---------- OpenClaw chat: separate page password ----------
const OC_AUTH_FILE = path.join(APP, 'data', 'openclaw-chat-auth.json');
const ocAttempts = { n: 0, until: 0 };
function ocAuthRecord() { try { return JSON.parse(fs.readFileSync(OC_AUTH_FILE, 'utf8')); } catch { return null; } }
function ocUnlocked(req) {
  const a = ocAuthRecord();
  if (!a || !a.token) return false;
  const m = String(req.headers.cookie || '').match(/(?:^|;\s*)ocauth=([a-f0-9]{64})/);
  if (!m) return false;
  const x = Buffer.from(m[1]), y = Buffer.from(a.token);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
async function openclawAuthHandler(req, res, rel) {
  if (rel === '/api/openclaw/status') return jsonSend(res, { unlocked: ocUnlocked(req) });
  if (req.method !== 'POST') return jsonSend(res, { error: 'method' }, 405);
  if (Date.now() < ocAttempts.until) return jsonSend(res, { error: '尝试次数过多，请 10 分钟后再试' }, 429);
  let raw = ''; for await (const c of req) { raw += c; if (raw.length > 1000) return jsonSend(res, { error: '请求过大' }, 413); }
  let pw; try { pw = JSON.parse(raw || '{}').password; } catch { return jsonSend(res, { error: '请求格式无效' }, 400); }
  const a = ocAuthRecord();
  if (!a || !a.salt || !a.hash || !a.token || typeof pw !== 'string') return jsonSend(res, { error: '页面密码未设置' }, 500);
  const h = Buffer.from(crypto.scryptSync(pw, Buffer.from(a.salt, 'hex'), 32).toString('hex'));
  const want = Buffer.from(a.hash);
  if (h.length !== want.length || !crypto.timingSafeEqual(h, want)) {
    ocAttempts.n++;
    if (ocAttempts.n >= 5) { ocAttempts.until = Date.now() + 10 * 60 * 1000; ocAttempts.n = 0; }
    return jsonSend(res, { error: '密码错误' }, 401);
  }
  ocAttempts.n = 0;
  res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store',
    'Set-Cookie': 'ocauth=' + a.token + '; Path=/api/openclaw; Max-Age=2592000; HttpOnly; Secure; SameSite=Strict' });
  return res.end(JSON.stringify({ ok: true, unlocked: true }));
}

async function openclawChatHandler(req, res) {
  if (!ocUnlocked(req)) return jsonSend(res, { error: 'need_password' }, 401);
  if (req.method !== 'POST') return jsonSend(res, { error: 'method' }, 405);
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > 12000) return jsonSend(res, { error: '消息过长' }, 413); }
  let text;
  try { text = JSON.parse(raw || '{}').text; } catch { return jsonSend(res, { error: '请求格式无效' }, 400); }
  if (typeof text !== 'string' || !text.trim() || Buffer.byteLength(text) > 3000) return jsonSend(res, { error: '消息为空或过长' }, 400);
  const b64 = Buffer.from(text.trim(), 'utf8').toString('base64');
  try {
    const out = await sshExec('sh /host/f50-app/openclaw-chat.sh ' + b64, 175000);
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(String(out).trim() + '\n');
  } catch (e) { return jsonSend(res, { error: 'agent 无回复：' + String((e && e.message) || e).slice(0, 120) }, 502); }
}

async function esimControlHandler(req, res, rel, url) {
  const run = (args, ms) => sshExec('sh /host/f50-app/esim-control.sh ' + args, ms).then(out => {
    const data = JSON.parse(out);
    jsonSend(res, data, data.error ? 400 : 200);
  }).catch(() => jsonSend(res, { error: '设备通道不可用；如刚切换配置，网络可能正在重连，请勿重复提交' }, 503));
  if (rel === '/api/esim/key') {
    if (req.method !== 'GET') return jsonSend(res, { error: 'method' }, 405);
    return run('key', 45000);
  }
  if (rel === '/api/esim/job') {
    if (req.method !== 'GET') return jsonSend(res, { error: 'method' }, 405);
    const id = url.searchParams.get('id') || '';
    if (!/^[a-f0-9]{32}$/.test(id)) return jsonSend(res, { error: '任务标识无效' }, 400);
    return run('job ' + id, 30000);
  }
  if (req.method !== 'POST') return jsonSend(res, { error: 'method' }, 405);
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > 34000) return jsonSend(res, { error: '请求过大' }, 413); }
  let body;
  try { body = JSON.parse(raw || '{}'); } catch { return jsonSend(res, { error: '请求格式无效' }, 400); }
  const op = body && body.op;
  if (op === 'switch' || op === 'delete') {
    if (typeof body.iccid !== 'string' || !/^\d{18,22}$/.test(body.iccid)) return jsonSend(res, { error: 'ICCID 格式无效' }, 400);
    return run(op + ' ' + body.iccid, 90000);
  }
  if (op === 'download') {
    if (typeof body.payload !== 'string' || !/^enc1\.[A-Za-z0-9_.-]{40,32000}$/.test(body.payload)) return jsonSend(res, { error: '激活码必须在浏览器端加密后提交' }, 400);
    return run('download ' + body.payload, 60000);
  }
  return jsonSend(res, { error: '不支持的操作' }, 400);
}

// Send only explicit Reef actions through the serialized device channel.
async function reefHandler(req, res) {
  const reject = (code,error) => jsonSend(res,{error},code);
  if (req.method !== 'POST') return reject(405,'需要 POST');
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return reject(415,'需要 JSON');
  const origin=req.headers.origin;
  if ((origin && !['https://'+req.headers.host,'http://'+req.headers.host].includes(origin)) || req.headers['sec-fetch-site']==='cross-site') return reject(403,'不允许跨站请求');
  let q;
  try {
    const chunks=[]; let bytes=0;
    for await (const buf of req) { bytes+=buf.length; if(bytes>8192)return reject(413,'请求过大'); chunks.push(buf); }
    q=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch { return reject(400,'请求格式错误'); }
  if(!q || !['status','latency','start','stop','add','update','delete','sub','node','mode'].includes(q.op)) return reject(400,'无效操作');
  const cmd={op:q.op};
  if(['sub','node','update','delete'].includes(q.op)) {
    if(!Number.isSafeInteger(q.index)||q.index<0) return reject(400,'索引错误');
    cmd.index=q.index;
  } else if(q.op==='mode') {
    if(!['rule','direct','global'].includes(q.mode)) return reject(400,'模式错误');
    cmd.mode=q.mode;
  } else if(q.op==='add') {
    if(typeof q.url!=='string'||!/^https:\/\//i.test(q.url))return reject(400,'需要 HTTPS 订阅链接');
    cmd.url=q.url; cmd.label=typeof q.label==='string'?q.label.slice(0,30):'';
  }
  const data=Buffer.from(JSON.stringify(cmd));
  if(data.length>8192)return reject(413,'请求过大');
  const script=`cd /host/f50-app/reef || exit 1
printf '%s' '${data.toString('base64')}' | base64 -d | /system/bin/curl -fsS -m 27 -H 'Content-Type: application/json' -b "f50auth=$(cat auth)" --data-binary @- http://192.168.0.1:8090/cgi-bin/reef/control
`;
  try {
    const obj=JSON.parse(await sshExec(script,32000));
    if(obj.error)return reject(400,obj.error);
    if(!Array.isArray(obj.nodes)||!Array.isArray(obj.subs))throw Error();
    const keys=['latency','running','mode','active','selected','format','nodes','subs','rules','ignored','skipped'];
    return jsonSend(res,Object.fromEntries(keys.map(k=>[k,obj[k]])));
  } catch { return reject(503,'F50 暂时无法连接，请刷新确认设备状态'); }
}

async function smsBridgeHandler(req, res, rel) {
  if (!['GET', 'POST'].includes(req.method)) return jsonSend(res, { error: 'method' }, 405);
  if ((rel === '/api/sms/send' || rel === '/api/sms/read') && req.method !== 'POST') return jsonSend(res, { error: 'method' }, 405);
  if (rel === '/api/sms/read' && !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return jsonSend(res, { error: '需要 JSON 请求' }, 415);
  try {
    let body;
    if (req.method === 'POST') {
      let raw = ''; for await (const chunk of req) { raw += chunk; if (Buffer.byteLength(raw) > 8192) return jsonSend(res, { error: '请求过大' }, 413); }
      body = JSON.parse(raw || '{}');
    }
    const endpoint = rel === '/api/sms/send' ? '/send' : rel.slice(4);
    const data = await smsBridge(endpoint, req.method, body);
    return jsonSend(res, data, data.error && !data.status ? 400 : 200);
  } catch (e) { return jsonSend(res, { ok: false, error: e.message }, 503); }
}

// ---------- 短信 ----------
const SMS_DB = path.join(APP, 'data', 'mmssms.db');
const SMS_SSH_BASE = SSH_ARGS.slice(0, -1);
let smsCache = null, smsAt = 0, smsInflight = null;

function pullSmsDb() {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(SMS_DB), { recursive: true });
    const p = spawn('ssh', [...SMS_SSH_BASE, 'cat /proc/1/root/data/data/com.android.providers.telephony/databases/mmssms.db']);
    const chunks = [];
    let err = '';
    let done = false;
    const finish = (e) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (e) return reject(e);
      try {
        fs.writeFileSync(SMS_DB, Buffer.concat(chunks));
        resolve();
      } catch (ex) { reject(ex); }
    };
    const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} finish(new Error('sms pull timeout')); }, 40000);
    p.stdout.on('data', d => chunks.push(d));
    p.stderr.on('data', d => { err += d; });
    p.on('error', e => finish(e));
    p.on('close', code => {
      if (code === 0 && chunks.length) finish(null);
      else finish(new Error('ssh ' + code + ' ' + err.slice(0, 80)));
    });
  });
}

function querySms() {
  const db = new DatabaseSync(SMS_DB, { readOnly: true });
  try {
    const rows = db.prepare(
      "select _id, address, body, date, read from sms where type = 1 order by date desc limit 40"
    ).all();
    const unread = db.prepare("select count(*) c from sms where type = 1 and read = 0").get();
    return {
      unread: Number(unread.c || 0),
      items: rows.map(r => ({
        id: Number(r._id),
        from: String(r.address || ''),
        body: String(r.body || ''),
        time: Number(r.date || 0),
        read: Number(r.read) === 1
      }))
    };
  } finally {
    db.close();
  }
}

async function smsHandler(req, res) {
  const now = Date.now();
  if (smsCache && now - smsAt < 20000) {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(smsCache));
  }
  if (!smsInflight) {
    smsInflight = sshExec('true', 8000)
      .catch(() => {})
      .then(() => pullSmsDb())
      .then(() => { smsCache = querySms(); smsAt = Date.now(); return smsCache; })
      .finally(() => { smsInflight = null; });
  }
  try {
    const data = await smsInflight;
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
  } catch (e) {
    res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: String(e.message || e) }));
  }
}

// ---------- Web Push ----------
const SUBS_FILE = path.join(APP, 'data', 'subs.json');
const VAPID_FILE = path.join(APP, 'data', 'vapid.json');
let vapid = null;

function initVapid() {
  try {
    if (fs.existsSync(VAPID_FILE)) vapid = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8'));
  } catch {}
  if (!vapid || !vapid.publicKey) {
    vapid = webpush.generateVAPIDKeys();
    fs.mkdirSync(path.dirname(VAPID_FILE), { recursive: true });
    fs.writeFileSync(VAPID_FILE, JSON.stringify(vapid));
  }
  webpush.setVapidDetails('mailto:f50@localhost', vapid.publicKey, vapid.privateKey);
}

function loadSubs() {
  try { return JSON.parse(fs.readFileSync(SUBS_FILE, 'utf8')); } catch { return []; }
}
function saveSubs(list) {
  fs.mkdirSync(path.dirname(SUBS_FILE), { recursive: true });
  fs.writeFileSync(SUBS_FILE, JSON.stringify(list, null, 1));
}

// prefs: { sms, call, missed }；缺省全部开启。kind=test 只发给指定订阅。
async function sendPush(title, body, tag, opts = {}) {
  const subs = loadSubs();
  if (!subs.length) return 0;
  const payload = JSON.stringify({ title, body, tag, kind: opts.kind || 'sms', url: opts.url || './#sms', at: Date.now() });
  const alive = [];
  let sent = 0;
  for (const s of subs) {
    const prefs = s.prefs || {};
    const want = opts.endpoint ? s.endpoint === opts.endpoint : prefs[opts.kind || 'sms'] !== false;
    if (!want) { alive.push(s); continue; }
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, payload, { TTL: opts.ttl || 3600, urgency: opts.urgency || 'normal' });
      alive.push(s); sent++;
    } catch (e) { if (e.statusCode !== 410 && e.statusCode !== 404) alive.push(s); }
  }
  if (alive.length !== subs.length) saveSubs(alive);
  return sent;
}

async function pushHandler(req, res, rel) {
  if (req.method !== 'POST') return jsonSend(res, { error: 'method' }, 405);
  let raw = '';
  for await (const c of req) { raw += c; if (raw.length > 8192) return jsonSend(res, { error: '请求过大' }, 413); }
  let b;
  try { b = JSON.parse(raw || '{}'); } catch { return jsonSend(res, { error: '请求格式无效' }, 400); }
  // 兼容旧版前端直接提交 subscription 对象
  const sub = b.subscription || (b.endpoint && b.keys ? b : null);
  const endpoint = (sub && sub.endpoint) || b.endpoint;
  if (typeof endpoint !== 'string' || !/^https:\/\//.test(endpoint) || endpoint.length > 1024) return jsonSend(res, { error: '订阅无效' }, 400);
  const list = loadSubs();
  const idx = list.findIndex(x => x.endpoint === endpoint);
  const clean = p => ({ sms: p.sms !== false, call: p.call !== false, missed: p.missed !== false });
  if (rel === '/api/push/subscribe') {
    if (!sub || !sub.keys || typeof sub.keys.p256dh !== 'string' || typeof sub.keys.auth !== 'string') return jsonSend(res, { error: '订阅无效' }, 400);
    const entry = { endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, prefs: clean(b.prefs || (idx >= 0 ? list[idx].prefs || {} : {})), ua: String(req.headers['user-agent'] || '').slice(0, 160), at: Date.now() };
    if (idx >= 0) list[idx] = entry; else list.push(entry);
    saveSubs(list);
    return jsonSend(res, { ok: true, prefs: entry.prefs });
  }
  if (rel === '/api/push/status') {
    return jsonSend(res, { subscribed: idx >= 0, prefs: idx >= 0 ? clean(list[idx].prefs || {}) : null, devices: list.length, bridgeOk: Date.now() - pushStats.lastPollOk < 90000, lastEvent: pushStats.lastEvent });
  }
  if (idx < 0) return jsonSend(res, { error: '此设备尚未开启推送' }, 404);
  if (rel === '/api/push/prefs') {
    list[idx].prefs = clean(b.prefs || {});
    saveSubs(list);
    return jsonSend(res, { ok: true, prefs: list[idx].prefs });
  }
  if (rel === '/api/push/unsubscribe') {
    list.splice(idx, 1); saveSubs(list);
    return jsonSend(res, { ok: true });
  }
  if (rel === '/api/push/test') {
    const n = await sendPush('F50 Pro 测试推送', '推送正常：新短信和来电会这样提醒你', 'test-' + Date.now(), { endpoint, kind: 'test', url: './' });
    return n ? jsonSend(res, { ok: true }) : jsonSend(res, { error: '推送服务拒绝了这个订阅，请关闭后重新开启' }, 502);
  }
  return jsonSend(res, { error: 'not found' }, 404);
}

// ---------- 设备事件长轮询 → 推送（短信 / 来电 / 未接来电） ----------
const CURSOR_FILE = path.join(APP, 'data', 'push-cursor.json');
let evCursor = { boot: '', seq: -1 };
try { evCursor = JSON.parse(fs.readFileSync(CURSOR_FILE, 'utf8')); } catch {}
const pushStats = { lastPollOk: 0, lastEvent: null, lastError: '' };
function eventPoll() {
  return new Promise((resolve, reject) => {
    const q = 'boot=' + encodeURIComponent(evCursor.boot || '') + '&after=' + Number(evCursor.seq) + '&wait=25';
    const p = spawn('ssh', [...SSH_ARGS.slice(0, -1), "/system/bin/curl -sS -m 32 'http://127.0.0.1:8091/events?" + q + "'"]);
    let out = '';
    const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} reject(new Error('timeout')); }, 45000);
    p.stdout.on('data', d => { out += d; });
    p.on('error', e => { clearTimeout(timer); reject(e); });
    p.on('close', code => { clearTimeout(timer); code === 0 ? resolve(out) : reject(new Error('ssh ' + code)); });
    p.stdin.end();
  });
}
function fmtNumber(n) { return String(n || '').trim() || '未知号码'; }
async function deliverEvent(ev) {
  pushStats.lastEvent = { kind: ev.kind, at: ev.at || Date.now() };
  if (ev.kind === 'sms') return sendPush('短信 · ' + fmtNumber(ev.number), String(ev.body || '').slice(0, 150), 'sms-' + ev.seq, { kind: 'sms', url: './#sms', ttl: 86400 });
  if (ev.kind === 'call') return sendPush('📞 来电 · ' + fmtNumber(ev.number), 'F50 Pro 正在响铃（网页无法接听）', 'call', { kind: 'call', url: './#phone', ttl: 60, urgency: 'high' });
  if (ev.kind === 'missed') return sendPush('未接来电 · ' + fmtNumber(ev.number), new Date(ev.at || Date.now()).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }), 'missed-' + ev.seq, { kind: 'missed', url: './#phone', ttl: 86400, urgency: 'high' });
}
async function eventLoop() {
  for (;;) {
    try {
      const d = JSON.parse(await eventPoll());
      if (!d || typeof d.boot !== 'string') throw new Error('bad response');
      for (const ev of d.events || []) {
        if (d.boot === evCursor.boot && ev.seq <= evCursor.seq) continue;
        try { await deliverEvent(ev); } catch {}
      }
      if (d.boot !== evCursor.boot || d.seq !== evCursor.seq) {
        evCursor = { boot: d.boot, seq: d.seq };
        try { fs.writeFileSync(CURSOR_FILE, JSON.stringify(evCursor)); } catch {}
      }
      pushStats.lastPollOk = Date.now(); pushStats.lastError = '';
    } catch (e) {
      pushStats.lastError = String(e.message || e);
      await new Promise(r => setTimeout(r, 5000));
    }
  }
}

let lastSmsId = 0;
let polling = false;

async function pollSms() {
  if (polling) return;
  polling = true;
  try {
    await pullSmsDb();
    smsCache = querySms();
    smsAt = Date.now();
    const top = smsCache.items.length ? smsCache.items[0].id : 0;
    if (lastSmsId && top > lastSmsId) {
      const fresh = smsCache.items.filter(i => i.id > lastSmsId).slice().reverse();
      for (const m of fresh) await sendPush('短信 · ' + m.from, m.body.slice(0, 150), 'sms-' + m.id);
    }
    if (top > lastSmsId) lastSmsId = top;
  } catch (e) {
    // 设备暂时不可达，忽略
  } finally {
    polling = false;
  }
}

let snap = null, snapAt = 0, snapInflight = null;
const SNAP_FILE = path.join(APP, 'data', 'snap.json');
try {
  if (fs.existsSync(SNAP_FILE)) {
    const cached = JSON.parse(fs.readFileSync(SNAP_FILE, 'utf8'));
    if (cached && cached.status) { snap = cached; snapAt = cached.at || 0; }
  }
} catch {}

function refreshSnap() {
  if (snapInflight) return snapInflight;
  snapInflight = collectDevice()
    .then(out => {
      const kv = parseKV(out);
      const st = buildStatus(kv);
      const clientData = JSON.parse(kv.CLIENTLIST || '{}');
      if (!Array.isArray(clientData.clients)) throw new Error('设备列表未就绪');
      const list = clientData.clients;
      const sv = String(kv.STORAGE || '').trim().split(/\s+/).map(Number);
      const totalKB = sv[0] || 0, freeKB = sv[1] || 0;
      snap = {
        at: Date.now(),
        status: Object.assign({}, st, {
          clients: list.length,
          led: String(kv.LED || '0').trim() !== '0'
        }),
        clients: list,
        storage: {
          totalGB: +(totalKB / 1048576).toFixed(2),
          usedGB: +((totalKB - freeKB) / 1048576).toFixed(2),
          freeGB: +(freeKB / 1048576).toFixed(2),
          pct: totalKB ? Math.round((totalKB - freeKB) * 100 / totalKB) : 0,
          samba: true,
          smbHost: '192.168.0.1'
        }
      };
      snapAt = Date.now();
      try { fs.writeFileSync(SNAP_FILE, JSON.stringify(snap)); } catch {}
      return snap;
    })
    .finally(() => { snapInflight = null; });
  return snapInflight;
}

function jsonSend(res, obj, code) {
  res.writeHead(code || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}


const FLOW_FILE = path.join(APP, 'data', 'flow.json');
function loadFlow() {
  try {
    const o = JSON.parse(fs.readFileSync(FLOW_FILE, 'utf8'));
    return Object.assign({ usedMB: 0, totalGB: 50, resetDay: 1, source: 'default', at: 0 }, o);
  } catch { return { usedMB: 0, totalGB: 50, resetDay: 1, source: 'default', at: 0 }; }
}
function saveFlow(o) {
  try { fs.mkdirSync(path.dirname(FLOW_FILE), { recursive: true }); fs.writeFileSync(FLOW_FILE, JSON.stringify(o, null, 1)); } catch {}
}
// Forward only the five accounting fields (or an explicit query action). The
// carrier credentials and the actual calibration state never belong to a tab.
async function cbnFlowHandler(req, res) {
  if (req.method !== 'POST') return jsonSend(res, { error: '仅接受 POST' }, 405);
  const { origin, host } = req.headers;
  if (req.headers['sec-fetch-site'] === 'cross-site' || (origin && !['https://'+host, 'http://'+host].includes(origin)))
    return jsonSend(res, { error: '请求来源无效' }, 403);
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return jsonSend(res, {error:'请提交 JSON'}, 415);
  const chunks = [];
  let n = 0, q;
  try {
    for await (const part of req) {
      if ((n += part.length) > 4096) return jsonSend(res, {error:'请求过大'}, 413);
      chunks.push(part);
    }
    q = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch { return jsonSend(res, {error:'无效请求'}, 400); }
  const fields = (o, names) => !!o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).sort().join(' ') === names;
  const query = fields(q, 'action') && q.action === 'query';
  const u = q?.data?.userData;
  if (!query && !(fields(q, 'data ok status timestamp') && q.ok === true && q.status === '000000' && Number.isSafeInteger(q.timestamp)
      && fields(q.data, 'respCode userData') && q.data.respCode === '000000' && fields(u, 'fee finBalance flow flowAll flowUserd')
      && [u.fee, u.flow, u.flowAll, u.flowUserd].every(Number.isSafeInteger) && typeof u.finBalance === 'string'
      && /^-?\d{1,6}(?:\.\d{1,2})?$/.test(u.finBalance))) return jsonSend(res, {error:'仅接受广电查询结果'}, 400);
  const body = Buffer.from(JSON.stringify(q)).toString('base64');
  const cmd = `cd /host/f50-app || exit 1
printf '%s' '${body}' | base64 -d | /system/bin/curl -sS -m 16 -w '\\n%{http_code}' -H 'Content-Type: application/json' -b "f50auth=$(cat reef/auth)" --data-binary @- http://192.168.0.1:8090/cgi-bin/flow/cbn
`;
  try {
    const raw = (await sshExec(cmd, 21000)).trim();
    const pos = raw.lastIndexOf('\n');
    const status = Number(raw.slice(pos+1)), data = JSON.parse(raw.slice(0,pos));
    if (status !== 200 || !data.ok) {
      if (data.error && [400,403,409,413,415,422,500,502,503].includes(status)) return jsonSend(res, {error:data.error}, status);
      throw Error('device');
    }
    if (!query) {
      if (data.source !== 'cbnApi' || !Number.isFinite(data.remainingGB) || !Number.isFinite(data.balanceYuan)) throw Error('flow');
      saveFlow(data);
    }
    return jsonSend(res, data);
  } catch { return jsonSend(res, { error: query ? '暂时无法连接广电查询客户端' : '校准结果未确认，请先刷新核对' }, 503); }
}

// Per-SIM SMS / HTTPS calibration is executed only on F50. This layer enforces
// login + same-origin JSON, forwards, and never stores API tokens or SMS replies.
async function carrierFlowHandler(req, res) {
  if (!['GET', 'POST'].includes(req.method)) return jsonSend(res, { error: '仅接受 GET 或 POST' }, 405);
  let b64 = '';
  if (req.method === 'POST') {
    const { origin, host } = req.headers;
    if (req.headers['sec-fetch-site'] === 'cross-site' || (origin && !['https://' + host, 'http://' + host].includes(origin)))
      return jsonSend(res, { error: '请求来源无效' }, 403);
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return jsonSend(res, { error: '请提交 JSON' }, 415);
    let raw = '';
    for await (const part of req) { raw += part; if (Buffer.byteLength(raw) > 8192) return jsonSend(res, { error: '请求过大' }, 413); }
    let obj; try { obj = JSON.parse(raw); } catch { return jsonSend(res, { error: '无效请求' }, 400); }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return jsonSend(res, { error: '无效请求' }, 400);
    b64 = Buffer.from(JSON.stringify(obj)).toString('base64');
  }
  const cmd = b64
    ? `cd /host/f50-app || exit 1\nprintf '%s' '${b64}' | base64 -d | /system/bin/curl -sS -m 24 -w '\\n%{http_code}' -H 'Content-Type: application/json' --data-binary @- -b "f50auth=$(cat reef/auth)" http://192.168.0.1:8090/cgi-bin/flow/carrier\n`
    : `cd /host/f50-app || exit 1\n/system/bin/curl -sS -m 12 -w '\\n%{http_code}' -b "f50auth=$(cat reef/auth)" http://192.168.0.1:8090/cgi-bin/flow/carrier\n`;
  try {
    const raw = (await sshExec(cmd, b64 ? 30000 : 16000)).trim();
    const pos = raw.lastIndexOf('\n');
    const status = Number(raw.slice(pos + 1));
    const data = JSON.parse(raw.slice(0, pos));
    if (!Number.isInteger(status) || status < 100) throw Error('device');
    if (status !== 200) {
      if (data && typeof data.error === 'string' && [400,401,403,405,409,413,415,502,503].includes(status)) return jsonSend(res, { error: data.error }, status);
      throw Error('device');
    }
    return jsonSend(res, data);
  } catch { return jsonSend(res, { error: '暂时无法连接 F50，请稍后重试' }, 503); }
}

function toMB(v, unit) {
  const n = parseFloat(v);
  if (!isFinite(n)) return null;
  const u = String(unit || 'MB').toUpperCase();
  if (u.indexOf('T') === 0) return n * 1024 * 1024;
  if (u.indexOf('G') === 0) return n * 1024;
  if (u.indexOf('K') === 0) return n / 1024;
  return n;
}
function parseSmsFlow(body) {
  const t = String(body || '').replace(/\s+/g, '');
  let used = null, left = null;
  let m = t.match(/(?:已用|已使用|使用量|流量已用)[^0-9]{0,8}([\d.]+)(TB|GB|MB|KB|G|M)/i);
  if (!m) m = t.match(/([\d.]+)(TB|GB|MB|KB|G|M)[^0-9]{0,6}(?:已用|已使用)/i);
  if (m) used = toMB(m[1], m[2]);
  let m2 = t.match(/(?:剩余|可用|还剩)[^0-9]{0,8}([\d.]+)(TB|GB|MB|KB|G|M)/i);
  if (m2) left = toMB(m2[1], m2[2]);
  return { used, left };
}

function statusHandler(req, res) {
  if (snap) return jsonSend(res, snap.status);
  refreshSnap().then(s => jsonSend(res, s.status))
    .catch(e => jsonSend(res, { error: String(e.message || e) }, 503));
}

const AUTH_FILE = path.join(APP, 'data', 'auth.json');
let AUTH_USER = process.env.F50_AUTH_USER || 'admin';
let AUTH_PASS = process.env.F50_AUTH_PASS || '';
try {
  if (fs.existsSync(AUTH_FILE)) {
    const a = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
    if (a.user) AUTH_USER = a.user;
    if (a.pass) AUTH_PASS = a.pass;
  } else {
    if (!AUTH_PASS) AUTH_PASS = crypto.randomBytes(18).toString('base64url');
    fs.mkdirSync(path.dirname(AUTH_FILE), { recursive: true });
    fs.writeFileSync(AUTH_FILE, JSON.stringify({ user: AUTH_USER, pass: AUTH_PASS }), { mode: 0o600 });
    console.error('已生成初始登录凭据到 data/auth.json；公网部署前请通过 F50_AUTH_USER / F50_AUTH_PASS 或该文件设置你自己的强密码。');
  }
} catch {}
if (!AUTH_PASS) AUTH_PASS = crypto.randomBytes(18).toString('base64url');
const AUTH_TOKEN = crypto.createHash('sha256').update('f50|' + AUTH_USER + '|' + AUTH_PASS).digest('hex');
const PUBLIC_PATHS = new Set(['/offline.html', '/login', '/style.css', '/app.js', '/sw.js', '/manifest.json', '/icon.svg', '/favicon.ico', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png']);

function isAuthed(req) {
  const c = req.headers.cookie || '';
  return c.split(';').some(function (x) { return x.trim() === 'f50auth=' + AUTH_TOKEN; });
}

function loginPage(err) {
  return '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
    '<link rel="icon" href="icon.svg?v=box01" type="image/svg+xml"><link rel="alternate icon" href="favicon.ico?v=box01"><link rel="apple-touch-icon" sizes="180x180" href="apple-touch-icon.png?v=box01">' +
    '<meta name="theme-color" content="#dfeaf9"><title>F50 Pro · 登录</title>' +
    '<style>*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:grid;place-items:center;' +
    'background:linear-gradient(180deg,#dfeaf9,#eef3fb 55%,#f6f8fc);font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;color:#111418}' +
    '.box{width:min(86vw,360px);background:#fff;border-radius:22px;padding:26px 22px;box-shadow:0 8px 30px rgba(17,35,74,.08);text-align:center}' +
    '.logo{width:54px;height:54px;border-radius:16px;margin:0 auto 14px;background:linear-gradient(140deg,#6ea8ff,#2f6bff);display:grid;place-items:center;color:#fff;font-size:26px}' +
    'h1{font-size:17px;margin:0 0 4px}p{font-size:12.5px;color:#8a8f99;margin:0 0 18px}' +
    'input{width:100%;padding:13px 14px;border:1px solid #e7ebf1;border-radius:12px;font-size:15px;background:#f7f9fc;outline:none}' +
    'input:focus{border-color:#8fb6ff;background:#fff}' +
    'button{width:100%;margin-top:12px;padding:13px;border:0;border-radius:12px;font-size:15px;font-weight:600;color:#fff;' +
    'background:linear-gradient(140deg,#4f8dff,#2f6bff);box-shadow:0 6px 16px rgba(47,107,255,.28)}' +
    '.err{color:#ef4444;font-size:12px;margin-top:10px;height:14px}</style></head><body>' +
    '<form class="box" id="f"><div class="logo"><svg viewBox="0 0 48 48" width="30" height="30" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="20" width="30" height="16" rx="4"/><path d="M17 28h.01"/><path d="M15 20V12M33 20V12"/></svg></div><h1>F50 Pro 控制台</h1><p>请输入访问密码</p>' +
    '<input id="p" type="password" inputmode="text" autocomplete="current-password" placeholder="密码" required>' +
    '<button type="submit">进入</button><div class="err" id="e">' + (err || '') + '</div></form>' +
    '<script>document.getElementById("f").addEventListener("submit",function(ev){ev.preventDefault();' +
    'var p=document.getElementById("p").value;' +
    'fetch("/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password:p})})' +
    '.then(function(r){return r.json()}).then(function(d){if(d.ok){location.replace("/")}else{document.getElementById("e").textContent="密码不正确"}})' +
    '.catch(function(){document.getElementById("e").textContent="网络错误"})});if("serviceWorker" in navigator)navigator.serviceWorker.register("/sw.js",{updateViaCache:"none"}).catch(function(){});</script><p style="text-align:center"><a href="http://192.168.0.1:8090/">局域网直连（需连接 F50 Wi-Fi）</a></p></body></html>';
}

async function loginHandler(req, res) {
  if (req.method === 'GET') {
    const lu = new URL(req.url, 'http://localhost');
    const t = lu.searchParams.get('t');
    if (t && t === AUTH_TOKEN) {
      res.writeHead(302, {
        'Set-Cookie': 'f50auth=' + AUTH_TOKEN + '; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax',
        'Location': '/',
        'Cache-Control': 'no-store'
      });
      return res.end();
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(loginPage(''));
  }
  let b = '';
  req.on('data', d => { b += d; });
  req.on('end', () => {
    let pass = '';
    try { pass = (JSON.parse(b) || {}).password || ''; } catch {}
    if (!AUTH_PASS || pass !== AUTH_PASS) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: false }));
    }
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Set-Cookie': 'f50auth=' + AUTH_TOKEN + '; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax',
      'Cache-Control': 'no-store'
    });
    res.end(JSON.stringify({ ok: true }));
  });
}

const termProxy = (req, res) => {
  const upstream = http.request({
    host: '127.0.0.1',
    port: TERM_PORT,
    path: req.url,
    method: req.method,
    headers: Object.assign({}, req.headers, { host: '127.0.0.1:' + TERM_PORT })
  }, (ur) => {
    res.writeHead(ur.statusCode, ur.headers);
    ur.pipe(res);
  });
  upstream.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('终端服务离线');
  });
  req.pipe(upstream);
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';

  if (rel === '/login') return loginHandler(req, res);

  if (!isAuthed(req) && !PUBLIC_PATHS.has(rel)) {
    const isHtml = (req.headers.accept || '').indexOf('text/html') >= 0 || rel === '/index.html' || rel === '/';
    if (isHtml) {
      res.writeHead(302, { Location: '/login', 'Cache-Control': 'no-store' });
      return res.end();
    }
    res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ error: 'unauthorized' }));
  }

  if (rel === '/term') { res.writeHead(302, { Location: '/term/' }); return res.end(); }
  if (rel.startsWith('/term/')) return termProxy(req, res);

  if (rel === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, mode: 'device-bridge' }));
  }
  if (rel === '/api/reef/control') return reefHandler(req, res);
  if (rel === '/api/flow/carrier') return carrierFlowHandler(req, res);
  if (rel === '/api/flow/calibrate') return jsonSend(res, { error: '请在数据流量页重新使用短信校准' }, 410);
  if (rel === '/api/status') return statusHandler(req, res);
  if (['/api/cells', '/api/speed', '/api/speed/run', '/api/speed/delete', '/api/uu', '/api/uu/start', '/api/uu/stop', '/api/clients', '/api/phone', '/api/phone/dial', '/api/phone/hangup', '/api/sms', '/api/sms/read', '/api/sms/send'].includes(rel)) return smsBridgeHandler(req, res, rel);
  if (rel === '/api/clients') {
    if (snap) return jsonSend(res, { clients: snap.clients });
    refreshSnap().then(s => jsonSend(res, { clients: s.clients }))
      .catch(e => jsonSend(res, { error: String(e.message || e) }, 503));
    return;
  }
  if (rel === '/api/openclaw/status' || rel === '/api/openclaw/unlock') return openclawAuthHandler(req, res, rel);
  if (rel === '/api/openclaw/chat') return openclawChatHandler(req, res);
  if (rel === '/api/esim/key' || rel === '/api/esim/job' || rel === '/api/esim/action') return esimControlHandler(req, res, rel, url);
  if (rel === '/api/esim') {
    if (req.method !== 'GET') return jsonSend(res, {error:'method'}, 405);
    sshExec('sh /host/f50-app/esim-read.sh', 45000).then(out => {
      const data = JSON.parse(out);
      jsonSend(res, data, data.error ? 503 : 200);
    }).catch(() => jsonSend(res, {error:'设备读卡通道不可用，请稍后重试'}, 503));
    return;
  }
  if (rel === '/api/sim/number') {
    if(req.method!=='POST'||req.headers['content-type']!=='application/json'||req.headers['sec-fetch-site']==='cross-site'||(req.headers.origin&&!['https://'+req.headers.host,'http://'+req.headers.host].includes(req.headers.origin)))return jsonSend(res,{error:'请求无效'},403);
    (async()=>{
      let raw='';for await(const part of req){raw+=part;if(raw.length>256)return jsonSend(res,{error:'请求过大'},413)}
      let q;try{q=JSON.parse(raw)}catch{}
      if(!['11','12'].includes(q?.slot)||(Object.hasOwn(q,'number')&&(typeof q.number!=='string'||(q.number!==''&&!/^\+?[0-9]{5,15}$/.test(q.number)))))return jsonSend(res,{error:'号码或卡槽无效'},400);
      const data=Buffer.from(JSON.stringify({slot:q.slot,number:q.number})).toString('base64');
      const result=JSON.parse(await sshExec(`cd /host/f50-app || exit 1
printf '%s' '${data}' | base64 -d | /system/bin/curl -fsS -m 7 -H 'Content-Type: application/json' -b "f50auth=$(cat reef/auth)" --data-binary @- http://192.168.0.1:8090/cgi-bin/sim/number
`));
      if(result.slot!==q.slot||typeof result.number!=='string')throw Error();
      jsonSend(res,{slot:q.slot,number:result.number});
    })().catch(()=>jsonSend(res,{error:'设备暂不可用'},503));return;
  }
  if (rel === '/api/sim' || rel === '/api/sim/switch') {
    const switching = rel.endsWith('/switch');
    if (req.method !== (switching ? 'POST' : 'GET')) return jsonSend(res, {error:'method'}, 405);
    const slot = url.searchParams.get('slot');
    if (switching && !['11','12'].includes(slot)) return jsonSend(res, {error:'请选择物理卡槽 SIM1 或 SIM2'}, 400);
    const command = 'sh /host/f50-app/sim-control.sh ' + (switching ? 'start ' + slot : 'list');
    sshExec(command, 20000).then(out => {
      const data = JSON.parse(out);
      jsonSend(res, data, data.error ? 400 : 200);
    }).catch(e => jsonSend(res, {error: e.message}, 503));
    return;
  }
  if (rel === '/api/led') {
    const on = url.searchParams.get('on');
    if (on === null) {
      return jsonSend(res, { on: snap ? snap.status.led : null });
    }
    const val = on === '1' ? '1' : '0';
    sshExec('echo ' + val + ' > /sys/class/leds/net_green/brightness; cat /sys/class/leds/net_green/brightness', 10000)
      .then(v => {
        if (snap) snap.status.led = val === '1';
        jsonSend(res, { ok: true, on: val === '1', value: String(v).trim() });
      })
      .catch(e => jsonSend(res, { error: String(e.message || e) }, 503));
    return;
  }
  if (rel === '/api/storage') {
    if (snap) return jsonSend(res, snap.storage);
    refreshSnap().then(s => jsonSend(res, s.storage))
      .catch(e => jsonSend(res, { error: String(e.message || e) }, 503));
    return;
  }
  if (rel === '/api/data') {
    const on = url.searchParams.get('on');
    if (on === null) {
      return androidExec('settings get global mobile_data', 10000)
        .then(v => jsonSend(res, { on: String(v).trim() === '1' }))
        .catch(e => jsonSend(res, { error: String(e.message || e) }, 503));
    }
    androidExec('svc data ' + (on === '1' ? 'enable' : 'disable') + '; sleep 1; settings get global mobile_data', 16000)
      .then(v => jsonSend(res, { ok: true, on: on === '1', raw: String(v).trim() }))
      .catch(e => jsonSend(res, { error: String(e.message || e) }, 503));
    return;
  }
  if (rel === '/api/roaming') {
    const on = url.searchParams.get('on');
    const hdr = " -H 'Referer: http://192.168.0.1:8080/' -H 'X-Requested-With: XMLHttpRequest'";
    const base = 'export PATH=/system/bin:$PATH; C=/system/bin/curl; G=http://192.168.0.1:8080/goform; ';
    if (on === null) {
      return sshExec(base + '$C -s -m 6 "$G/goform_get_cmd_process?isTest=false&multi_data=1&cmd=ConnectionMode"', 15000)
        .then(out => {
          let v = 'off';
          try { v = JSON.parse(String(out).trim()).autoConnectWhenRoaming || 'off'; } catch {}
          jsonSend(res, { on: v === 'on' });
        })
        .catch(e => jsonSend(res, { error: String(e.message || e) }, 503));
    }
    const val = on === '1' ? 'on' : 'off';
    const sh = base + '$C -s -m 8 -X POST "$G/goform_set_cmd_process"' + hdr +
      ' -d "goformId=SET_CONNECTION_MODE&ConnectionMode=auto_dial&dial_roam_setting_option=' + val + '&isTest=false&notCallback=true"; sleep 2; ' +
      '$C -s -m 6 "$G/goform_get_cmd_process?isTest=false&multi_data=1&cmd=ConnectionMode"';
    return sshExec(sh, 25000)
      .then(out => {
        const t = String(out);
        const ok = t.indexOf('"result":"success"') >= 0;
        let v = '';
        try { v = (JSON.parse(t.slice(t.indexOf('{', t.lastIndexOf('success')))) || {}).autoConnectWhenRoaming || ''; } catch {}
        jsonSend(res, { ok: ok || v === val, on: v ? v === 'on' : val === 'on' });
      })
      .catch(e => jsonSend(res, { error: String(e.message || e) }, 503));
  }
  if (rel === '/api/netmode') {
    const mode = url.searchParams.get('mode');
    const hdr = " -H 'Referer: http://192.168.0.1:8080/' -H 'X-Requested-With: XMLHttpRequest'";
    const base = 'export PATH=/system/bin:$PATH; C=/system/bin/curl; G=http://192.168.0.1:8080/goform; ';
    if (mode === null) {
      return sshExec(base + '$C -s -m 6 "$G/goform_get_cmd_process?isTest=false&multi_data=1&cmd=BearerPreference,network_net_select,network_type"', 15000)
        .then(out => {
          let bp = '';
          try { const j = JSON.parse(String(out).trim()); bp = j.net_select || j.BearerPreference || ''; } catch {}
          jsonSend(res, { mode: bp, raw: String(out) });
        })
        .catch(e => jsonSend(res, { error: String(e.message || e) }, 503));
    }
    const map = { auto: 'WCDMA_preferred', '3g': 'Only_WCDMA', '2g': 'Only_GSM' };
    const val = map[mode] || 'WCDMA_preferred';
    const sh = base + '$C -s -m 8 -X POST "$G/goform_set_cmd_process"' + hdr +
      ' -d "goformId=SET_BEARER_PREFERENCE&BearerPreference=' + val + '&isTest=false&notCallback=true"; sleep 2; ' +
      '$C -s -m 6 "$G/goform_get_cmd_process?isTest=false&multi_data=1&cmd=BearerPreference,network_net_select"';
    return sshExec(sh, 25000)
      .then(out => jsonSend(res, { ok: String(out).indexOf('success') >= 0, mode, raw: String(out).slice(-160) }))
      .catch(e => jsonSend(res, { error: String(e.message || e) }, 503));
  }
  if (rel === '/api/flow/cbn') return cbnFlowHandler(req, res);
  if (rel === '/api/flow') {
    if (!['GET','POST'].includes(req.method)) return jsonSend(res, {error:'method'}, 405);
    if (req.method === 'POST' && (req.headers['sec-fetch-site'] === 'cross-site' || (req.headers.origin && !['https://'+req.headers.host,'http://'+req.headers.host].includes(req.headers.origin)))) return jsonSend(res, {error:'请求无效'}, 403);
    (async () => {
      let body = null;
      if (req.method === 'POST') {
        let raw = ''; for await (const part of req) { raw += part; if (raw.length > 1024) return jsonSend(res, {error:'请求过大'}, 413); }
        let q; try { q = JSON.parse(raw); } catch {}
        if (!q || typeof q !== 'object') return jsonSend(res, {error:'请求无效'}, 400);
        const pick = {};
        for (const k of ['remainingGB','balanceYuan','usedMB','totalGB','resetDay']) if ((k === 'balanceYuan' && q[k] === null) || (typeof q[k] === 'number' && Number.isFinite(q[k]))) pick[k] = q[k];
        if (!Object.keys(pick).length) return jsonSend(res, {error:'数值无效'}, 400);
        body = Buffer.from(JSON.stringify(pick)).toString('base64');
      }
      const cmd = body
        ? `cd /host/f50-app || exit 1\nprintf '%s' '${body}' | base64 -d | /system/bin/curl -sS -m 10 -H 'Content-Type: application/json' -b "f50auth=$(cat reef/auth)" --data-binary @- http://192.168.0.1:8090/cgi-bin/flow/list\n`
        : `cd /host/f50-app || exit 1\n/system/bin/curl -fsS -m 10 -b "f50auth=$(cat reef/auth)" http://192.168.0.1:8090/cgi-bin/flow/list\n`;
      let data;
      try { data = JSON.parse(await sshExec(cmd, 20000)); } catch {
        if (body) return jsonSend(res, {error:'设备暂不可用，未保存'}, 503);
        return jsonSend(res, Object.assign(loadFlow(), {stale:true}));
      }
      if (data.error) return jsonSend(res, data, 400);
      saveFlow(data);
      jsonSend(res, data);
    })().catch(() => jsonSend(res, {error:'设备暂不可用'}, 503));
    return;
  }
  if (rel === '/api/diag') {
    const script = [
      'echo "GW:"',
      'ip route 2>/dev/null | awk "/default/ {print \\$3; exit}"',
      'echo "LAN:"',
      'ping -c 3 -W 2 192.168.0.1 2>/dev/null | tail -3',
      'echo "WAN:"',
      'ping -c 3 -W 2 223.5.5.5 2>/dev/null | tail -3',
      'echo "PUBLIC:"',
      'curl -s -m 8 https://ipinfo.io/json 2>/dev/null'
    ].join('\n');
    sshExec(script, 20000)
      .then(out => jsonSend(res, { raw: String(out) }))
      .catch(e => jsonSend(res, { error: String(e.message || e) }, 503));
    return;
  }
  if (rel === '/api/speedtest') {
    sshExec("/system/bin/curl -s -o /dev/null -w '%{speed_download} %{time_total}' --max-time 20 'https://speed.cloudflare.com/__down?bytes=10000000'", 28000)
      .then(out => {
        const parts = String(out).trim().split(/\s+/);
        const bps = Number(parts[0] || 0);
        jsonSend(res, { mbps: +(bps * 8 / 1e6).toFixed(1), sec: Number(parts[1] || 0) });
      })
      .catch(e => jsonSend(res, { error: String(e.message || e) }, 503));
    return;
  }
  if (rel === '/api/push/key') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ key: vapid ? vapid.publicKey : '' }));
  }
  if (rel.startsWith('/api/push/')) return pushHandler(req, res, rel);
  if (rel.startsWith('/api/')) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'not found' }));
  }

  const file = path.join(ROOT, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end('forbidden'); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('not found'); }
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-store, max-age=0',
      'CDN-Cache-Control': 'no-store',
      'Cloudflare-CDN-Cache-Control': 'no-store'
    });
    res.end(buf);
  });
});

server.on('upgrade', (req, socket, head) => {
  if (!req.url || !req.url.startsWith('/term/')) { socket.destroy(); return; }
  if (!isAuthed(req)) {
    socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }
  const upstream = net.connect(TERM_PORT, '127.0.0.1', () => {
    const headers = Object.keys(req.headers).map((k) => k + ': ' + req.headers[k]).join('\r\n');
    upstream.write(req.method + ' ' + req.url + ' HTTP/1.1\r\n' + headers + '\r\n\r\n');
    if (head && head.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.on('error', () => socket.destroy());
  socket.on('error', () => upstream.destroy());
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('f50-app on http://0.0.0.0:' + PORT);
  initVapid();
  refreshSnap().catch(() => {});
  setInterval(() => { refreshSnap().catch(() => {}); }, 15000);
  // 短信/来电推送改由设备事件长轮询驱动（原 60 秒拉 mmssms.db 的方式已停用）
  eventLoop();
});
