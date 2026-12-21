#!/usr/bin/env node
// F50 flow core. Invoked once per CGI request through flow-https/node.
// Files in D: flow.json (public accounting), flow-carrier.json + flow-carrier-job.json + flow-meter.state (0600, never web-served).
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { normalizeApi, publicApi, queryApi as realQueryApi } from './flow-https.mjs';
import { parseUsage } from './flow-sms.mjs';

const MODE = process.argv[2] || '';
const IN_CHROOT = fs.existsSync('/host/f50-app');
const D = process.env.F50_FLOW_DIR || (IN_CHROOT ? '/host/f50-app' : '/data/adb/openclaw/rootfs/host/f50-app');
const MODEM = process.env.F50_MODEM_URL || 'http://192.168.0.1:8080/goform/goform_get_cmd_process';
const BRIDGE = process.env.F50_BRIDGE_URL || 'http://127.0.0.1:8091';
const CBN_SOCK = process.env.F50_CBN_SOCK || ((IN_CHROOT ? '' : '/data/adb/openclaw/rootfs') + '/root/f50-cbn.sock');
const queryApi = process.env.F50_FLOW_HTTPS_MODULE ? (await import(process.env.F50_FLOW_HTTPS_MODULE)).queryApi : realQueryApi;
const F = {
  flow: path.join(D, 'flow.json'),
  meter: path.join(D, 'flow-meter.state'),
  settings: path.join(D, 'flow-carrier.json'),
  job: path.join(D, 'flow-carrier-job.json'),
  auth: path.join(D, 'reef', 'auth'),
  lock: path.join(D, '.flow-carrier.lock'),
};
const LIMIT = { list: 1024, cbn: 4096, carrier: 8192 };
const CODES = ['cbn', 'cmcc', 'cucc', 'ctcc', 'custom'];
const OPERATORS = {
  cbn: { name: '中国广电', number: '10099', command: '', portal: 'https://www.10099.com.cn/' },
  cmcc: { name: '中国移动', number: '10086', command: 'CXLL', portal: 'https://www.10086.cn/' },
  cucc: { name: '中国联通', number: '10010', command: 'CXLL', portal: 'https://www.10010.com/' },
  ctcc: { name: '中国电信', number: '10001', command: '108', portal: 'https://www.189.cn/' },
  custom: { name: '其他 / 境外运营商', number: '', command: '', portal: '' },
};
const HOME_MNC = { '00': 'cmcc', '02': 'cmcc', '04': 'cmcc', '07': 'cmcc', '08': 'cmcc', '01': 'cucc', '06': 'cucc', '09': 'cucc', '03': 'ctcc', '05': 'ctcc', '11': 'ctcc', '15': 'cbn' };

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function fail(status, message) { throw new HttpError(status, message); }
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const fields = (o, names) => isObj(o) && Object.keys(o).sort().join(' ') === names;
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const inRange = (v, lo, hi) => isNum(v) && v >= lo && v < hi;
const round = (n, d) => Number(n.toFixed(d));
const opName = code => (code && OPERATORS[code] ? OPERATORS[code].name : null);
const randId = () => crypto.randomBytes(8).toString('hex');
const cleanText = (s, max) => typeof s === 'string' ? Array.from(s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')).slice(0, max).join('') : '';
const sha = s => crypto.createHash('sha256').update(s).digest('hex');

// ---------- CGI I/O ----------
function respond(status, body) {
  const text = JSON.stringify(body) + '\n';
  process.stdout.write('Status: ' + status + '\r\nContent-Type: application/json; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: ' + Buffer.byteLength(text) + '\r\n\r\n' + text);
}
function readInput(mode) {
  const method = String(process.env.REQUEST_METHOD || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'POST') fail(405, '仅接受 GET 或 POST');
  if (method === 'GET') return { method, body: '' };
  if (process.env.HTTP_SEC_FETCH_SITE === 'cross-site') fail(403, '请求来源无效');
  const origin = process.env.HTTP_ORIGIN || '', host = process.env.HTTP_HOST || '';
  if (origin && host && origin !== 'http://' + host && origin !== 'https://' + host) fail(403, '请求来源无效');
  if (!/^application\/json(?:;|$)/i.test(process.env.CONTENT_TYPE || '')) fail(415, '请提交 JSON');
  const raw = process.env.CONTENT_LENGTH || '';
  if (!/^\d+$/.test(raw)) fail(400, '无效请求');
  const len = Number(raw), max = LIMIT[mode] || 4096;
  if (len > max) fail(413, '请求过大');
  const buf = Buffer.alloc(len);
  let off = 0;
  while (off < len) {
    let n = 0;
    try { n = fs.readSync(0, buf, off, len - off, null); }
    catch (e) { if (e.code === 'EAGAIN') continue; if (e.code === 'EOF') break; throw e; }
    if (!n) break;
    off += n;
  }
  if (off !== len) fail(400, '读取请求失败');
  return { method, body: buf.toString('utf8') };
}
function parseJson(text) {
  let obj;
  try { obj = JSON.parse(text); } catch { fail(400, '无法解析请求'); }
  if (!isObj(obj)) fail(400, '无效请求');
  return obj;
}
function checkAuth() {
  let expected = '';
  try { expected = fs.readFileSync(F.auth, 'utf8').trim(); } catch { fail(503, '鉴权配置不可用'); }
  let token = '';
  for (const part of String(process.env.HTTP_COOKIE || '').split(';')) {
    const m = /^\s*f50auth=([^\s;]+)\s*$/.exec(part);
    if (m) token = m[1];
  }
  if (!token || !expected || token !== expected) fail(401, '请重新登录');
}

// ---------- Files / locks ----------
function readJson(file) {
  try { const o = JSON.parse(fs.readFileSync(file, 'utf8')); return isObj(o) ? o : null; } catch { return null; }
}
function writeJson(file, obj, mode = 0o600) {
  const tmp = file + '.tmp-' + process.pid + '-' + randId().slice(0, 8);
  let fd;
  try {
    fd = fs.openSync(tmp, 'wx', mode);
    fs.writeFileSync(fd, JSON.stringify(obj) + '\n');
    try { fs.fsyncSync(fd); } catch {}
    fs.closeSync(fd); fd = null;
    fs.renameSync(tmp, file);
    try { fs.chmodSync(file, mode); } catch {}
  } catch {
    if (fd !== undefined && fd !== null) { try { fs.closeSync(fd); } catch {} }
    try { fs.unlinkSync(tmp); } catch {}
    fail(500, '暂时无法保存');
  }
}
function acquireLock() {
  for (let i = 0; i < 2; i++) {
    try {
      fs.mkdirSync(F.lock, { mode: 0o700 });
      fs.writeFileSync(path.join(F.lock, 'pid'), String(process.pid));
      return true;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let stale = true;
      try {
        const st = fs.statSync(F.lock);
        const pid = Number(fs.readFileSync(path.join(F.lock, 'pid'), 'utf8'));
        let alive = false;
        if (Number.isInteger(pid) && pid > 1) { try { process.kill(pid, 0); alive = true; } catch {} }
        stale = !alive || Date.now() - st.mtimeMs > 45000;
      } catch {}
      if (!stale) return false;
      try { fs.rmSync(F.lock, { recursive: true, force: true }); } catch {}
    }
  }
  return false;
}
async function withLock(fn) {
  if (!acquireLock()) fail(409, '正在处理另一项操作，请稍后再试');
  try { return await fn(); }
  finally { try { fs.rmSync(F.lock, { recursive: true, force: true }); } catch {} }
}

// ---------- Small local HTTP calls (modem / bridge / private socket) ----------
function localRequest(target, { method = 'GET', body = null, headers = {}, timeoutMs = 5000, maxBytes = 131072 } = {}) {
  return new Promise((resolve, reject) => {
    let req;
    const isOpts = typeof target === 'object';
    const opts = isOpts ? target : new URL(target);
    req = http.request(opts, { method, headers: { ...(body != null ? { 'Content-Length': Buffer.byteLength(body) } : {}), ...headers } }, res => {
      const chunks = []; let size = 0;
      res.on('data', d => {
        size += d.length;
        if (size > maxBytes) { req.destroy(new Error('too large')); return; }
        chunks.push(d);
      });
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (body != null) req.write(body);
    req.end();
  });
}
function parseRemote(text) { try { return JSON.parse(text); } catch { return null; } }
async function bridgeSmsList() {
  const r = await localRequest(BRIDGE + '/sms', { timeoutMs: 20000, maxBytes: 4 * 1024 * 1024 });
  if (r.status !== 200) throw new Error('bridge');
  const j = parseRemote(r.text);
  if (!isObj(j) || !Array.isArray(j.items)) throw new Error('bridge');
  return j;
}
async function bridgeSend(number, content, requestId) {
  const r = await localRequest(BRIDGE + '/send', { method: 'POST', body: JSON.stringify({ number, content, requestId }), headers: { 'Content-Type': 'application/json' }, timeoutMs: 24000, maxBytes: 16384 });
  return { status: r.status, json: parseRemote(r.text) };
}

// ---------- SIM identity (home subscriber, never the serving/roaming network) ----------
function getpropHomePlmn() {
  try {
    const out = execFileSync('/system/bin/getprop', ['gsm.sim.operator.numeric'], { timeout: 1200, encoding: 'utf8' });
    const parts = String(out).split(',').map(s => s.trim()).filter(s => /^\d{5,6}$/.test(s));
    return parts.length ? parts[parts.length - 1] : '';
  } catch { return ''; }
}
function detectPlmn(imsi, propPlmn) {
  let plmn = '';
  if (imsi && imsi.length >= 5) plmn = imsi.slice(0, 5);
  else if (propPlmn) plmn = propPlmn;
  if (!plmn || !/^\d{5,6}$/.test(plmn)) return { plmn: null, mcc: null, detected: null, detectedName: null };
  const mcc = plmn.slice(0, 3);
  if (mcc === '460') {
    const code = HOME_MNC[plmn.slice(3, 5)] || null;
    return { plmn: plmn.slice(0, 5), mcc, detected: code, detectedName: code ? opName(code) : null };
  }
  return { plmn, mcc, detected: 'custom', detectedName: OPERATORS.custom.name };
}
async function getSim() {
  let raw;
  try {
    const q = MODEM + (MODEM.includes('?') ? '&' : '?') + 'isTest=false&multi_data=1&cmd=' + encodeURIComponent('sim_slot,sim_iccid,iccid,sim_imsi,imsi,modem_main_state');
    const r = await localRequest(q, { timeoutMs: 5000, maxBytes: 32768 });
    if (r.status !== 200) throw new Error('modem');
    raw = parseRemote(r.text);
    if (!isObj(raw)) throw new Error('modem');
  } catch {
    return { present: false, slot: null, tag: null, plmn: null, mcc: null, detected: null, detectedName: null, error: '暂时无法读取 SIM 卡信息' };
  }
  const slot = ['11', '12'].includes(String(raw.sim_slot)) ? String(raw.sim_slot) : null;
  const icc = [raw.sim_iccid, raw.iccid].filter(x => typeof x === 'string' && /^[0-9]{18,22}[fF]?$/.test(x));
  const imsiList = [raw.sim_imsi, raw.imsi].filter(x => typeof x === 'string' && /^([0-9]{6}|[0-9]{7})[0-9]{8}$/.test(x));
  const card = ((icc[0] || imsiList[0] || '').toUpperCase()) || null;
  const d = detectPlmn(imsiList[0] || '', getpropHomePlmn());
  return { present: Boolean(slot && card), slot, tag: card ? sha(card).slice(0, 32) : null, ...d, error: null };
}
const slotName = s => s === '11' ? 'SIM 1' : s === '12' ? 'SIM 2' : null;
const profileKey = sim => sim && (sim.tag || (sim.slot ? 'slot:' + sim.slot : null));

// ---------- Settings (per inserted SIM) ----------
function loadSettings() {
  const o = readJson(F.settings) || {};
  return { version: 1, profiles: isObj(o.profiles) ? o.profiles : {} };
}
function getProfile(st, key) {
  if (!key || !/^(?:[0-9a-f]{32}|slot:(?:11|12))$/.test(key)) return {};
  const p = Object.prototype.hasOwnProperty.call(st.profiles, key) ? st.profiles[key] : null;
  return isObj(p) ? p : {};
}
function setProfile(st, key, p) {
  if (!/^(?:[0-9a-f]{32}|slot:(?:11|12))$/.test(key)) fail(409, '未检测到可配置的 SIM 卡');
  st.profiles[key] = p;
}
function saveSettings(st) { writeJson(F.settings, { version: 1, profiles: st.profiles }, 0o600); }
function effectiveCarrier(profile, sim) {
  if (CODES.includes(profile.carrier)) return profile.carrier;
  return (sim && sim.detected) || null;
}
function presetSms(code) {
  const p = code && OPERATORS[code];
  return p ? { number: p.number || '', command: p.command || '', keyword: '' } : { number: '', command: '', keyword: '' };
}
function effectiveSms(profile, code) {
  const s = profile.sms;
  if (isObj(s)) return { number: typeof s.number === 'string' ? s.number : '', command: typeof s.command === 'string' ? s.command : '', keyword: typeof s.keyword === 'string' ? s.keyword : '', isCustom: true };
  return { ...presetSms(code), isCustom: false };
}
function validateSms(b) {
  const number = typeof b.number === 'string' ? b.number.trim() : '';
  const command = typeof b.command === 'string' ? b.command.trim() : '';
  const keyword = typeof b.keyword === 'string' ? b.keyword.trim() : '';
  if (!/^\+?[0-9]{3,20}$/.test(number)) fail(400, '查询号码格式不正确');
  if (!command || Array.from(command).length > 30 || /[\u0000-\u001f\u007f]/.test(command)) fail(400, '请填写 30 字符以内的短信查询指令');
  if (Array.from(keyword).length > 30 || /[\u0000-\u001f\u007f]/.test(keyword)) fail(400, '回复关键词最多 30 个字符');
  return { number, command, keyword };
}

// ---------- Meter / flow ----------
function readMeter() {
  const out = { slot: null, updated: 0, totals: {}, cards: {}, tag: null, ok: false };
  let text = '';
  try { text = fs.readFileSync(F.meter, 'utf8'); } catch { return out; }
  for (const line of text.split('\n')) {
    const t = line.trim().split(/\s+/);
    if (!t[1]) continue;
    if (t[0] === 'S' && (t[1] === '11' || t[1] === '12')) out.slot = t[1];
    else if (t[0] === 'U') { const v = Number(t[1]); if (Number.isFinite(v)) out.updated = v * 1000; }
    else if (t[0] === 'T') { const v = Number(t[2]); if (Number.isFinite(v) && v >= 0) out.totals[t[1]] = v; }
    else if (t[0] === 'C') { const v = Number(t[2]); if (/^[0-9a-f]{32}$/.test(t[1]) && Number.isFinite(v) && v >= 0) out.cards[t[1]] = v; }
    else if (t[0] === 'I') out.tag = /^[0-9a-f]{32}$/.test(t[1]) ? t[1] : null;
  }
  out.ok = out.updated > 0 && Date.now() - out.updated < 180000 && (out.slot === '11' || out.slot === '12');
  return out;
}
function loadFlow() {
  const o = readJson(F.flow) || {};
  return Object.assign({ usedMB: 0, totalGB: 50, resetDay: 1, source: 'default', at: 0 }, o);
}
function writeFlow(o) { writeJson(F.flow, o, 0o600); }
function flowWithLive(f, meter, now) {
  const out = { ...f };
  out.meter = { slot: meter.slot, updated: meter.updated, ok: meter.updated > 0 && now - meter.updated < 180000 };
  if (!out.carrier && typeof out.source === 'string' && out.source.startsWith('cbn')) out.carrier = 'cbn';
  if (isNum(out.remainingGB)) {
    let usedBytes = null;
    if (out.meterTag) {
      const match = meter.tag === out.meterTag;
      out.meter.tagMatch = match;
      if (match) usedBytes = Math.max(0, (Number.isFinite(meter.cards[out.meterTag]) ? meter.cards[out.meterTag] : 0) - (isNum(out.meterBase) ? out.meterBase : 0));
    } else if (out.meterSlot && Number.isFinite(meter.totals[out.meterSlot])) {
      usedBytes = Math.max(0, meter.totals[out.meterSlot] - (isNum(out.meterBase) ? out.meterBase : 0));
    }
    if (usedBytes != null) {
      out.sinceUsedMB = Math.round(usedBytes / 1048576 * 100) / 100;
      out.liveRemainingGB = Math.max(0, Math.round((out.remainingGB - usedBytes / 1073741824) * 100) / 100);
    }
  }
  if (isNum(out.remainingGB) || out.carrier) out.carrierName = opName(out.carrier);
  return out;
}
function cbnReady() { try { return fs.statSync(CBN_SOCK).isSocket(); } catch { return false; } }

// ---------- Carrier / SMS calibration job ----------
function loadJob() { const j = readJson(F.job); return j && typeof j.status === 'string' ? j : { status: 'idle' }; }
function saveJob(j) { if (j && j.status === 'idle') writeJson(F.job, { status: 'idle' }, 0o600); else writeJson(F.job, j, 0o600); }
function jobActive(job, now) {
  if (!job) return false;
  if (job.status === 'sending') return now - (job.startedAt || 0) < 30000;
  if (job.status === 'waiting') return now < (job.expireAt || 0);
  if (job.status === 'preview' && job.candidate) return now < (job.candidate.expiresAt || 0);
  return false;
}
function jobView(job, now, sim) {
  if (!job || !job.status || job.status === 'idle') return { status: 'idle' };
  const out = { id: job.id || null, status: job.status, method: job.method || null, carrier: job.carrier || null, carrierName: opName(job.carrier), number: job.number || null, command: job.command || null, keyword: job.keyword || null, startedAt: job.startedAt || null, expireAt: job.expireAt || null, error: job.error || null, reply: job.reply || null };
  if (job.status === 'sending' && now - (job.startedAt || 0) >= 30000) { out.status = 'failed'; out.error = '发送结果未确认，请先查看发件箱，不要自动重试'; }
  if (job.status === 'waiting' && now >= (job.expireAt || 0)) { out.status = 'expired'; out.error = '等待超时，未收到可用的查询回复'; }
  if (job.status === 'preview') {
    const c = job.candidate;
    if (!c || now >= (c.expiresAt || 0)) { out.status = 'expired'; out.error = '结果已超过 5 分钟，请重新查询'; }
    else out.candidate = {
      id: c.id, remainingGB: c.remainingGB, balanceYuan: isNum(c.balanceYuan) ? c.balanceYuan : null, source: c.source, method: c.method,
      carrier: c.carrier || null, carrierName: opName(c.carrier) || OPERATORS.custom.name, queryAt: c.queryAt, receivedAt: c.receivedAt,
      expiresAt: c.expiresAt, reply: c.reply || null,
      forCurrentSim: Boolean(sim && sim.present && (c.tag || null) === (sim.tag || null) && c.slot === sim.slot),
    };
  }
  if (job.status === 'saved' && job.savedAt) out.savedAt = job.savedAt;
  return out;
}
function senderMatches(from, number) {
  const f = String(from || '').replace(/[^0-9]/g, ''), n = String(number || '').replace(/[^0-9]/g, '');
  if (!f || !n) return false;
  for (const base of [n, '86' + n]) {
    if (f === base) return true;
    if (f.startsWith(base) && /^\d{1,6}$/.test(f.slice(base.length))) return true;
  }
  return false;
}

async function buildSnapshot() {
  const now = Date.now();
  const sim = await getSim();
  const st = loadSettings();
  const key = profileKey(sim);
  const profile = getProfile(st, key);
  const eff = effectiveCarrier(profile, sim);
  const sms = effectiveSms(profile, eff);
  const job = jobView(loadJob(), now, sim);
  const cbnOn = cbnReady();
  return {
    ok: true, now, canEdit: Boolean(key),
    sim: { present: sim.present, slot: sim.slot, slotName: slotName(sim.slot), plmn: sim.plmn, mcc: sim.mcc, detected: sim.detected, detectedName: sim.detectedName, error: sim.error || null },
    profile: {
      carrier: CODES.includes(profile.carrier) ? profile.carrier : 'auto',
      effectiveCarrier: eff, effectiveName: opName(eff) || (eff === 'custom' ? OPERATORS.custom.name : null),
      sms: { number: sms.number, command: sms.command, keyword: sms.keyword, isCustom: Boolean(sms.isCustom), presetNumber: eff ? presetSms(eff).number : '', presetCommand: eff ? presetSms(eff).command : '' },
      api: publicApi(profile.api || null) ? publicApi(profile.api) : null,
    },
    presets: CODES.map(code => ({ code, name: OPERATORS[code].name, number: OPERATORS[code].number, command: OPERATORS[code].command, portal: OPERATORS[code].portal || '', verifiedSms: code !== 'cbn' && code !== 'custom' })),
    job, cbnReady: cbnOn,
  };
}

async function saveCarrierAction(b) {
  if (b.carrier !== 'auto' && !CODES.includes(b.carrier)) fail(400, '运营商选项无效');
  await withLock(async () => {
    const sim = await getSim(); const key = profileKey(sim);
    if (!key) fail(409, '未检测到可配置的 SIM 卡');
    const st = loadSettings(); const profile = getProfile(st, key);
    const before = effectiveCarrier(profile, sim);
    const next = { ...profile };
    if (b.carrier === 'auto') delete next.carrier; else next.carrier = b.carrier;
    const after = effectiveCarrier(next, sim);
    if (after !== before && next.sms) delete next.sms;
    setProfile(st, key, next); saveSettings(st);
  });
}
async function saveSmsAction(b) {
  const sms = validateSms(b);
  await withLock(async () => {
    const sim = await getSim(); const key = profileKey(sim);
    if (!key) fail(409, '未检测到可配置的 SIM 卡');
    const st = loadSettings(); const profile = getProfile(st, key);
    setProfile(st, key, { ...profile, sms }); saveSettings(st);
  });
}
async function saveApiAction(b) {
  await withLock(async () => {
    const sim = await getSim(); const key = profileKey(sim);
    if (!key) fail(409, '未检测到可配置的 SIM 卡');
    const st = loadSettings(); const profile = getProfile(st, key);
    const next = { ...profile };
    if (b.api === null) delete next.api;
    else {
      let normalized;
      try { normalized = normalizeApi(b.api, profile.api || null); } catch (e) { fail(400, typeof e.message === 'string' && e.message ? e.message : '接口配置无效'); }
      next.api = normalized;
    }
    setProfile(st, key, next); saveSettings(st);
  });
}
async function apiQueryAction() {
  await withLock(async () => {
    const sim = await getSim(); const key = profileKey(sim);
    if (!sim.present || !key) fail(409, '未检测到当前 SIM 卡');
    const st = loadSettings(); const profile = getProfile(st, key);
    if (!profile.api) fail(400, '尚未配置联网查询接口');
    const now = Date.now(); const old = loadJob();
    if (jobActive(old, now)) fail(409, '已有校准正在进行，请先完成或取消');
    let result;
    try { result = await queryApi(profile.api); }
    catch (e) { fail(502, cleanText(e && e.message ? e.message : '', 90) || '联网查询失败，请检查接口配置'); }
    if (!isObj(result) || !inRange(result.remainingGB, 0, 1000000)) fail(502, '接口返回的流量数值无效');
    if (result.balanceYuan !== undefined && !inRange(result.balanceYuan, -100000, 1000000)) fail(502, '接口返回的余额数值无效');
    const ts = Date.now();
    const candidate = { id: randId(), remainingGB: round(result.remainingGB, 4), source: 'carrierApi', method: 'api', carrier: effectiveCarrier(profile, sim), tag: sim.tag || null, slot: sim.slot, queryAt: ts, receivedAt: ts, expiresAt: ts + 300000 };
    if (isNum(result.balanceYuan)) candidate.balanceYuan = round(result.balanceYuan, 2);
    saveJob({ id: candidate.id, status: 'preview', method: 'api', carrier: candidate.carrier, startedAt: ts, expireAt: candidate.expiresAt, candidate });
  });
}
async function smsStartAction(b) {
  const sms = validateSms(b);
  const started = await withLock(async () => {
    const sim = await getSim(); const key = profileKey(sim);
    if (!sim.present || !key) fail(409, '未检测到当前 SIM 卡');
    const now = Date.now(); const old = loadJob();
    if (jobActive(old, now)) fail(409, '已有校准正在进行，请先完成或取消');
    const st = loadSettings(); const profile = getProfile(st, key);
    const next = { ...profile, sms };
    setProfile(st, key, next); saveSettings(st);
    let inbox;
    try { inbox = await bridgeSmsList(); } catch { fail(502, '短信服务暂不可用，无法准备查询'); }
    let maxId = 0;
    for (const m of inbox.items) if (m && Number.isInteger(m.id) && m.id > maxId) maxId = m.id;
    const id = randId();
    const job = { id, status: 'sending', method: 'sms', number: sms.number, command: sms.command, keyword: sms.keyword, carrier: effectiveCarrier(next, sim), tag: sim.tag || null, slot: sim.slot, key, maxId, startedAt: now, expireAt: now + 30000, requestId: 'flow-' + id };
    saveJob(job);
    return job;
  });
  const requestId = 'flow-' + started.id;
  let outcome;
  try {
    const r = await bridgeSend(sms.number, sms.command, requestId);
    outcome = { transport: false, status: r.status, json: r.json };
  } catch { outcome = { transport: true }; }
  await withLock(async () => {
    const cur = loadJob();
    if (!cur || cur.id !== started.id) return;
    const now = Date.now();
    if (outcome.transport) { cur.status = 'failed'; cur.error = '发送结果未确认，请先查看发件箱，不要自动重试'; }
    else if (outcome.json && outcome.json.ok === true && (outcome.json.status === 'sent' || outcome.json.status === 'pending')) { cur.status = 'waiting'; cur.sendStatus = outcome.json.status; cur.sentAt = now; cur.expireAt = now + 120000; }
    else { cur.status = 'failed'; cur.error = (outcome.json && typeof outcome.json.error === 'string' && outcome.json.error) || '设备未能发送查询短信'; }
    saveJob(cur);
  });
  const sim = await getSim();
  return { ok: true, job: jobView(loadJob(), Date.now(), sim) };
}
async function smsPollAction() {
  await withLock(async () => {
    let job = loadJob();
    if (!job || job.status === 'idle' || job.status === 'saved' || job.status === 'failed' || job.status === 'cancelled' || job.status === 'expired' || job.status === 'preview') return;
    const now = Date.now();
    if (job.status === 'sending') {
      if (now - (job.startedAt || 0) >= 30000) { job.status = 'failed'; job.error = '发送结果未确认，请先查看发件箱，不要自动重试'; saveJob(job); }
      return;
    }
    if (job.status !== 'waiting') return;
    if (now >= (job.expireAt || 0)) { job.status = 'expired'; job.error = '等待超时，未收到可用的查询回复'; saveJob(job); return; }
    let inbox;
    try { inbox = await bridgeSmsList(); } catch { fail(503, '短信服务暂时不可用，请稍后重试'); }
    const msgs = (inbox.items || []).filter(m => m && Number.isInteger(m.id) && m.id > (job.maxId || 0) && m.direction === 'received' && senderMatches(m.from, job.number)).sort((a, b) => a.id - b.id);
    let chosen = null, lastErr = '';
    for (const m of msgs) {
      const text = String(m.body == null ? '' : m.body).slice(0, 8000);
      try {
        const r = parseUsage(text, job.keyword ? { anchor: job.keyword } : {});
        if (r && inRange(r.remainingGB, 0, 1000000)) chosen = { m, value: r.remainingGB };
      } catch (e) { lastErr = cleanText(e && e.message ? e.message : '', 80); }
    }
    if (chosen) {
      const ts = Date.now(); const reply = cleanText(String(chosen.m.body == null ? '' : chosen.m.body), 400);
      const candidate = { id: randId(), remainingGB: round(chosen.value, 4), source: 'carrierSms', method: 'sms', carrier: job.carrier || null, tag: job.tag || null, slot: job.slot, queryAt: Number.isFinite(chosen.m.time) ? chosen.m.time : ts, receivedAt: ts, expiresAt: ts + 300000, reply };
      job.status = 'preview'; job.candidate = candidate; job.reply = reply; job.expireAt = ts + 300000; delete job.error;
      saveJob(job);
    } else if (msgs.length) {
      job.status = 'failed'; job.error = lastErr || '回复中没有明确的通用剩余流量'; job.reply = cleanText(String(msgs[msgs.length - 1].body == null ? '' : msgs[msgs.length - 1].body), 400);
      saveJob(job);
    }
  });
}
async function confirmAction(b) {
  const id = typeof b.id === 'string' && /^[0-9a-f]{8,64}$/.test(b.id) ? b.id : '';
  if (!id) fail(400, '缺少确认编号');
  return await withLock(async () => {
    const now = Date.now(); const job = loadJob(); const c = job && job.candidate;
    if (!job || job.status !== 'preview' || !c || c.id !== id) fail(409, '结果已失效，请重新查询');
    if (now >= (c.expiresAt || 0)) fail(409, '结果已超过 5 分钟，请重新查询');
    const sim = await getSim();
    if (!sim.present) fail(409, '未检测到当前 SIM 卡');
    if ((c.tag || null) !== (sim.tag || null) || c.slot !== sim.slot) fail(409, 'SIM 卡或卡槽已变化，请重新校准');
    const m = readMeter();
    if (!(m.updated > 0 && Date.now() - m.updated < 180000)) fail(409, '流量计暂未更新，请稍后重试');
    if (m.slot !== sim.slot) fail(409, '流量计正在读取另一张 SIM，请稍后重试');
    if (c.tag && m.tag && m.tag !== c.tag) fail(409, '流量计正在读取另一张 SIM，请稍后重试');
    let base = null, tagForRecord = null;
    if (c.tag && m.tag === c.tag && Number.isFinite(m.cards[c.tag])) { base = m.cards[c.tag]; tagForRecord = c.tag; }
    else if (Number.isFinite(m.totals[sim.slot])) base = m.totals[sim.slot];
    if (!Number.isFinite(base) || base < 0) base = 0;
    const prev = loadFlow();
    const next = { source: c.source, carrier: c.carrier || null, remainingGB: c.remainingGB, at: Date.now(), queryAt: Number.isFinite(c.queryAt) ? c.queryAt : Date.now(), meterSlot: sim.slot, meterBase: Math.round(base), resetDay: Number.isInteger(prev.resetDay) ? prev.resetDay : 1 };
    if (isNum(c.balanceYuan)) next.balanceYuan = c.balanceYuan;
    if (tagForRecord) next.meterTag = tagForRecord;
    writeFlow(next);
    saveJob({ status: 'idle' });
    return Object.assign({ ok: true }, flowWithLive(next, readMeter(), Date.now()));
  });
}
async function cancelAction() {
  await withLock(async () => {
    const job = loadJob(); const now = Date.now();
    if (!job || job.status === 'idle') return;
    if (job.status === 'sending' && now - (job.startedAt || 0) < 30000) fail(409, '短信正在提交，请等待结果');
    saveJob({ status: 'idle' });
  });
}

async function carrierMode(ri) {
  if (ri.method === 'GET') return { status: 200, body: await buildSnapshot() };
  const b = parseJson(ri.body);
  switch (b.action) {
    case 'saveCarrier': await saveCarrierAction(b); break;
    case 'saveSms': await saveSmsAction(b); break;
    case 'saveApi': await saveApiAction(b); break;
    case 'apiQuery': await apiQueryAction(); break;
    case 'smsStart': { const out = await smsStartAction(b); return { status: 200, body: out }; }
    case 'smsPoll': await smsPollAction(); break;
    case 'confirm': { const saved = await confirmAction(b); return { status: 200, body: saved }; }
    case 'cancel': await cancelAction(); break;
    default: fail(400, '未知操作');
  }
  return { status: 200, body: await buildSnapshot() };
}

// ---------- Manual / legacy flow list endpoint ----------
async function manualRemainingAction(b) {
  if (!inRange(b.remainingGB, 0, 1000000)) fail(400, '数值无效');
  if (Object.prototype.hasOwnProperty.call(b, 'balanceYuan') && b.balanceYuan !== null && !inRange(b.balanceYuan, -100000, 1000000)) fail(400, '数值无效');
  return await withLock(async () => {
    const now = Date.now(); const prev = loadFlow();
    const m = readMeter(); const sim = await getSim();
    const slot = m.slot || (sim && sim.slot) || '11';
    let tag = null, base = null;
    if (sim && sim.present && sim.slot === slot && sim.tag && m.tag === sim.tag && Number.isFinite(m.cards[sim.tag])) { tag = sim.tag; base = m.cards[sim.tag]; }
    if (!Number.isFinite(base)) base = Number.isFinite(m.totals[slot]) ? m.totals[slot] : 0;
    let carrier = prev.carrier || null;
    if (sim && sim.present) {
      const st = loadSettings(); const key = profileKey(sim);
      carrier = effectiveCarrier(getProfile(st, key), sim) || carrier;
    }
    const next = { source: 'carrierManual', carrier, remainingGB: b.remainingGB, at: now, meterSlot: slot, meterBase: Math.round(base), resetDay: Number.isInteger(prev.resetDay) ? prev.resetDay : 1 };
    if (Object.prototype.hasOwnProperty.call(b, 'balanceYuan')) { if (b.balanceYuan !== null) next.balanceYuan = b.balanceYuan; }
    else if (isNum(prev.balanceYuan)) next.balanceYuan = prev.balanceYuan;
    if (tag) next.meterTag = tag;
    writeFlow(next);
    return Object.assign({ ok: true }, flowWithLive(next, readMeter(), Date.now()), { cbnReady: cbnReady() });
  });
}
async function listMode(ri) {
  if (ri.method === 'GET') return { status: 200, body: Object.assign({ ok: true, cbnReady: cbnReady() }, flowWithLive(loadFlow(), readMeter(), Date.now())) };
  const b = parseJson(ri.body);
  if (Object.prototype.hasOwnProperty.call(b, 'remainingGB')) return { status: 200, body: await manualRemainingAction(b) };
  if (!inRange(b.usedMB, 0, 1e9) || !inRange(b.totalGB, 0, 1e9) || !Number.isInteger(b.resetDay) || b.resetDay < 1 || b.resetDay > 28) fail(400, '套餐数值无效');
  const body = await withLock(async () => {
    const now = Date.now();
    const next = { usedMB: b.usedMB, totalGB: b.totalGB, resetDay: b.resetDay, source: 'manual', at: now };
    writeFlow(next);
    return Object.assign({ ok: true }, flowWithLive(next, readMeter(), Date.now()), { cbnReady: cbnReady() });
  });
  return { status: 200, body };
}

// ---------- CBN query result import (existing contract, now with card binding) ----------
function cbnSafe(q) {
  const integer = v => typeof v === 'number' && Number.isInteger(v) && Math.abs(v) < 9007199254740991;
  const kib = v => integer(v) && v >= 0 && v < 1048576000000;
  if (!isObj(q) || q.ok !== true || q.status !== '000000' || !isObj(q.data) || q.data.respCode !== '000000' || !integer(q.timestamp)) return null;
  const u = q.data.userData; if (!isObj(u)) return null;
  if (!kib(u.flow) || !kib(u.flowAll) || !kib(u.flowUserd) || u.flow + u.flowUserd !== u.flowAll) return null;
  if (!integer(u.fee) || !(u.fee > -10000000 && u.fee < 100000000)) return null;
  if (typeof u.finBalance !== 'string' || !/^-?[0-9]{1,6}(?:\.[0-9]{1,2})?$/.test(u.finBalance) || Math.round(parseFloat(u.finBalance) * 100) !== u.fee) return null;
  return { ok: true, status: '000000', timestamp: q.timestamp, data: { respCode: '000000', userData: { fee: u.fee, finBalance: u.finBalance, flow: u.flow, flowAll: u.flowAll, flowUserd: u.flowUserd } } };
}
function cbnFresh(q) {
  const nowSec = Date.now() / 1000, t = q.timestamp / 1000;
  return t >= nowSec - 300 && t <= nowSec + 30;
}
function cbnShapeApply(q) {
  const u = q && q.data && q.data.userData;
  return fields(q, 'data ok status timestamp') && isObj(q.data) && fields(q.data, 'respCode userData') && isObj(u) && fields(u, 'fee finBalance flow flowAll flowUserd');
}
function cbnSocketQuery() {
  return new Promise((resolve, reject) => {
    const body = '{}';
    const req = http.request({ socketPath: CBN_SOCK, path: '/contact-web/api/busi/qryUserInfo', method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, res => {
      const chunks = []; let size = 0;
      res.on('data', d => { size += d.length; if (size > 65536) { req.destroy(new Error('too large')); return; } chunks.push(d); });
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error('status'));
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new Error('json')); }
      });
      res.on('error', reject);
    });
    req.setTimeout(12000, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end(body);
  });
}
async function cbnMode(ri) {
  if (ri.method !== 'POST') fail(405, '仅接受 POST');
  const q = parseJson(ri.body);
  const query = fields(q, 'action') && q.action === 'query';
  const apply = cbnShapeApply(q);
  if (!query && !apply) fail(400, '仅接受广电查询结果');
  let source = q;
  if (query) {
    if (!cbnReady()) fail(503, '尚未连接广电授权客户端，可导入查询结果或手动校准');
    try { source = await cbnSocketQuery(); } catch { fail(502, '广电查询失败，请检查授权客户端'); }
  }
  const safe = cbnSafe(source);
  if (!safe) fail(422, '广电查询未成功或流量、余额不一致');
  if (!cbnFresh(safe)) fail(422, '查询时间无效，请使用 5 分钟内的新结果');
  if (query) return { status: 200, body: safe };
  return await withLock(async () => {
    const now = Date.now(); const job = loadJob();
    if (job && ((job.status === 'sending' || job.status === 'waiting') && jobActive(job, now))) fail(409, '短信校准尚未结束');
    if (!fs.existsSync(F.flow) || !fs.existsSync(F.meter)) fail(409, '结果未更新、卡槽已切换或流量计过期，请刷新后重试');
    const m = readMeter(); const mNow = Date.now();
    if (!(m.updated > 0 && mNow - m.updated < 180000 && (m.slot === '11' || m.slot === '12'))) fail(409, '结果未更新、卡槽已切换或流量计过期，请刷新后重试');
    const prev = loadFlow();
    if (!(safe.timestamp > (prev.at || 0) && safe.timestamp > (prev.queryAt || 0))) fail(409, '结果未更新、卡槽已切换或流量计过期，请刷新后重试');
    let sim = null; try { sim = await getSim(); } catch {}
    if (sim && sim.present && sim.slot === m.slot && m.tag && sim.tag !== m.tag) fail(409, '流量计正在读取另一张 SIM，请稍后重试');
    let tag = null;
    if (sim && sim.present && sim.slot === m.slot && sim.tag && m.tag === sim.tag) tag = sim.tag;
    else if (m.tag) tag = m.tag;
    let base = (tag && Number.isFinite(m.cards[tag])) ? m.cards[tag] : (Number.isFinite(m.totals[m.slot]) ? m.totals[m.slot] : NaN);
    if (!Number.isFinite(base) || base < 0) fail(409, '结果未更新、卡槽已切换或流量计过期，请刷新后重试');
    const u = safe.data.userData;
    const next = { source: 'cbnApi', carrier: 'cbn', remainingGB: u.flow / 1048576, balanceYuan: u.fee / 100, totalGB: u.flowAll / 1048576, usedMB: u.flowUserd / 1024, resetDay: Number.isInteger(prev.resetDay) ? prev.resetDay : 1, queryAt: safe.timestamp, at: mNow, meterSlot: m.slot, meterBase: Math.round(base) };
    if (tag) next.meterTag = tag;
    writeFlow(next);
    if (job && job.status !== 'sending' && job.status !== 'waiting') saveJob({ status: 'idle' });
    return { status: 200, body: Object.assign({ ok: true }, flowWithLive(next, readMeter(), Date.now())) };
  });
}

// ---------- Entry ----------
async function main() {
  if (!['list', 'cbn', 'carrier'].includes(MODE)) return { status: 404, body: { error: 'not found' } };
  checkAuth();
  const ri = readInput(MODE);
  if (MODE === 'list') return await listMode(ri);
  if (MODE === 'cbn') return await cbnMode(ri);
  return await carrierMode(ri);
}
main().then(r => { respond(r.status, r.body); process.exit(0); }).catch(e => {
  if (e instanceof HttpError) { respond(e.status, { error: e.message }); process.exit(0); }
  if (process.env.F50_DEBUG) { try { process.stderr.write(String(e && e.stack || e) + '\n'); } catch {} }
  respond(500, { error: '设备端处理失败，请稍后重试' });
  process.exit(0);
});
