import dns from 'node:dns/promises';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import os from 'node:os';
import tls from 'node:tls';

const MAX_REPLY = 256 * 1024, TIMEOUT_MS = 8000;
const UNIT = Object.freeze({ B: 1 / 2 ** 30, KB: 1 / 2 ** 20, MB: 1 / 1024, GB: 1,
  TB: 1024, MB10: 1e6 / 2 ** 30, GB10: 1e9 / 2 ** 30 });
const SECRET = '网址或请求体不能包含凭据，请用独立密钥栏';
const URL_PARAMS = '网址不能带查询参数，请将密钥填在独立密钥栏';
const BAD_HOST = '接口必须使用 HTTPS 公网域名和 443 端口';
const FAILED = '接口返回失败或授权已过期，请检查密钥';
const forbidden = new Set(['__proto__', 'constructor', 'prototype']);
class ApiError extends Error {}
function fail(message) { throw new ApiError(message); }
function string(value, max = 256) {
  if (typeof value !== 'string' || value.length > max) fail('接口配置格式或长度不正确');
  return value;
}

// Anything in the URL or POST JSON may later be shown in the editor.
function sensitive(name) {
  const key = name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  return /token|secret|pass(?:word|wd|phrase|code)|authorization|credential|cookie|session|apikey|accesskey|privatekey|authkey|signature|密钥|秘钥|密码|口令|令牌|凭据|验证码/u.test(key)
    || /^(?:x)?(?:key|pwd|pass|auth|authcode|bearer|basic|sign|sig|sid|jwt|ak|sk|appkey|clientkey|username|userpass|登录名|用户名)$/u.test(key);
}
function checkText(text, token) {
  if ((token && (text === token || (token.length >= 8 && text.includes(token))))
    || /\b(?:bearer|basic)\s+\S|-----BEGIN .*PRIVATE KEY-----|\beyJ[\w-]+\.[\w-]+\.[\w-]+/i.test(text)
    || /(?:token|api[-_]?key|secret|pwd|pass(?:word|wd)?|authorization|cookie|session(?:id)?|signature|\b(?:key|sign|auth|jwt))['"]?\s*[:=]/i.test(text)) fail(SECRET);
}
function endpoint(raw, token) {
  const text = string(raw, 2048).trim();
  if (!/^https:\/\/[^/]/i.test(text) || /[\s\x00-\x1f\x7f\\#]/.test(text)) fail(BAD_HOST);
  const authority = text.slice(8).split(/[/?]/, 1)[0];
  if (authority.includes('@')) fail(SECRET);
  if (authority.includes('%') || authority.endsWith(':')) fail(BAD_HOST);
  if (text.includes('?')) fail(URL_PARAMS);
  let url;
  try { url = new URL(text); } catch { fail(BAD_HOST); }
  const host = url.hostname, labels = host.split('.');
  if (url.protocol !== 'https:' || url.port || isIP(host) || host.length > 253 || labels.length < 2
    || labels.some(s => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s))
    || !/^(?:[a-z]{2,63}|xn--[a-z0-9-]+)$/.test(labels.at(-1))
    || /(?:^|\.)(?:localhost|metadata|instance-data)(?:\.|$)/.test(host)
    || /\.(?:local|localdomain|internal|lan|home|corp|intranet|arpa|invalid|onion|test|example)$/.test(host)) fail(BAD_HOST);
  let path;
  try { path = decodeURIComponent(url.pathname); } catch { fail('接口网址编码不正确'); }
  checkText(path, token);
  if (/\/(?:api[-_]?key|access[-_]?token|token|secret|password|auth)\/[^/]+/i.test(path)
    || (token && path.split('/').includes(token))) fail(SECRET);
  return url.href;
}
function checkBody(value, token, depth = 0) {
  if (depth > 24 || (typeof value === 'number' && (!Number.isFinite(value)
    || (Number.isInteger(value) && !Number.isSafeInteger(value))))) fail('请求体嵌套过深或数值过大');
  if (typeof value === 'string') checkText(value, token);
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    if (forbidden.has(key) || sensitive(key)) fail(SECRET);
    checkText(key, token);
    checkBody(child, token, depth + 1);
  }
}
function bodyOf(raw, method, token) {
  const body = string(raw, 16384).trim();
  if (!body) return '';
  if (method !== 'POST' || Buffer.byteLength(body) > 16384) fail('仅 POST 可填写请求体，最多 16 KB');
  let obj;
  try { obj = JSON.parse(body); } catch { fail('POST 请求体必须是 JSON 对象'); }
  if (!obj || Array.isArray(obj) || typeof obj !== 'object') fail('POST 请求体必须是 JSON 对象');
  checkBody(obj, token);
  // Return exactly what was validated, not hidden earlier duplicate properties.
  return JSON.stringify(obj);
}

// A small data-only grammar, not JS or JSONPath. Both a.0.b and a[0].b work.
function segments(path) {
  if (!path || /\.\[/.test(path)) fail('字段路径格式不正确');
  const keys = path.replace(/\[(0|[1-9]\d{0,5})\]/g, '.$1').replace(/^\./, '').split('.');
  if (path.startsWith('.') || /\][^.\[]/.test(path) || keys.length > 24 || keys.some(key =>
    forbidden.has(key) || !/^(?:[\p{L}_][\p{L}\p{N}_-]{0,63}|0|[1-9]\d{0,5})$/u.test(key))) fail('字段路径格式不正确');
  return keys;
}
function fieldPath(raw, optional = false) {
  const path = string(raw).trim();
  if (path || !optional) segments(path);
  return path;
}

export function normalizeApi(input, previous = null) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('请填写接口配置');
  const { method = 'GET', auth = 'none', unit = 'GB' } = input;
  if (!['GET', 'POST'].includes(method) || !['none', 'bearer', 'key'].includes(auth)
    || typeof unit !== 'string' || !Object.hasOwn(UNIT, unit)) fail('请求方式、鉴权方式或流量单位不正确');
  const typed = string(input.token ?? '', 4096);
  const target = endpoint(input.url, typed);
  let token = auth === 'none' ? '' : typed;
  if (auth !== 'none') {
    if (!token && previous?.url === target && previous.auth === auth) token = previous.token;
    if (typeof token !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(token)) fail('请在独立密钥栏填写有效密钥');
    if (!typed) endpoint(target, token);
  }
  const path = fieldPath(input.path), balancePath = fieldPath(input.balancePath ?? '', true);
  const successPath = fieldPath(input.successPath ?? '', true), successValue = string(input.successValue ?? '').trim();
  if (Boolean(successPath) !== Boolean(successValue)) fail('成功字段和成功值需要一起填写');
  const body = bodyOf(input.body ?? '', method, token || typed);
  const visible = { url: target, method, body, auth, path, unit, balancePath, successPath, successValue };
  // A saved key must not reappear in another visible field, even while changing providers.
  for (const key of [token, typed, previous?.token]) {
    if (typeof key === 'string' && key.length >= 8 && Object.values(visible).some(s => s.includes(key))) fail(SECRET);
  }
  return { ...visible, token };
}

export function publicApi(config) {
  if (!config) return null;
  try {
    const { token, ...safe } = normalizeApi(config);
    return { ...safe, hasToken: Boolean(token) };
  } catch { return null; }
}

// Reject mixed public/private answers too. Only native global-unicast IPv6 is
// eligible: no mapped IPv4, NAT64 prefixes, zone IDs, link-local or multicast.
const blocked = new BlockList(), v6Global = new BlockList();
v6Global.addSubnet('2000::', 3, 'ipv6');
for (const cidr of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.31.196.0/24', '192.52.193.0/24',
  '192.88.99.0/24', '192.168.0.0/16', '192.175.48.0/24', '198.18.0.0/15', '198.51.100.0/24',
  '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4', '168.63.129.16/32',
  '2001::/23', '2001:db8::/32', '2002::/16', '2620:4f:8000::/48', '3ffe::/16', '3fff::/20',
]) {
  const [addr, prefix] = cidr.split('/');
  blocked.addSubnet(addr, Number(prefix), addr.includes(':') ? 'ipv6' : 'ipv4');
}
async function resolveTarget(host) {
  const records = await dns.lookup(`${host}.`, { all: true, order: 'verbatim' });
  const local = new BlockList();
  for (const row of Object.values(os.networkInterfaces()).flat()) {
    if (row) local.addAddress(row.address.split('%')[0], row.family === 'IPv6' ? 'ipv6' : 'ipv4');
  }
  if (!records.length) fail('接口域名无法解析');
  for (const { address, family } of records) {
    const type = family === 6 ? 'ipv6' : 'ipv4';
    if (![4, 6].includes(family) || isIP(address) !== family || address.includes('%')
      || (family === 6 && !v6Global.check(address, type)) || blocked.check(address, type)
      || local.check(address, type)) fail(BAD_HOST);
  }
  return records.find(r => r.family === 4) ?? records[0];
}

async function readResponse(res) {
  try {
    const headers = res.headers;
    if (!(res.statusCode >= 200 && res.statusCode < 300)) fail('接口请求未成功，请检查地址和鉴权');
    if ((headers['content-encoding'] && !/^identity$/i.test(headers['content-encoding']))
      || (headers['content-type'] && !/^application\/(?:[\w.+-]+\+)?json(?:\s*;|$)/i.test(headers['content-type']))) fail('接口必须返回未压缩 JSON');
    if (Number(headers['content-length']) > MAX_REPLY) fail('接口响应过大');
    let size = 0;
    const chunks = [];
    for await (const chunk of res) {
      size += chunk.length;
      if (size > MAX_REPLY) fail('接口响应过大');
      chunks.push(chunk);
    }
    if (res.complete === false) fail('接口响应不完整');
    try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
    catch { fail('接口未返回有效 JSON'); }
  } finally { res.destroy(); }
}
function request(url, config, record, signal) {
  // Numeric socket destination prevents a second DNS lookup. Preserve the
  // original Host, SNI and certificate identity; don't use a global proxy/pool.
  const { hostname, pathname, search } = url;
  const { method, body, auth, token } = config;
  const headers = { Host: hostname, Accept: 'application/json', 'Accept-Encoding': 'identity', Connection: 'close' };
  if (auth === 'bearer') headers.Authorization = `Bearer ${token}`;
  if (auth === 'key') headers['X-API-Key'] = token;
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json; charset=utf-8';
    headers['Content-Length'] = Buffer.byteLength(body);
  }
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: record.address, family: record.family, port: 443, path: pathname + search, method, headers,
      servername: hostname, rejectUnauthorized: true, agent: false, signal, maxHeaderSize: 16384,
      checkServerIdentity: (_, cert) => tls.checkServerIdentity(hostname, cert),
    }, response => readResponse(response).then(resolve, reject));
    req.once('error', reject);
    req.end(body || undefined);
  });
}

const FAILURE_TEXT = /失败|错误|过期|失效|未登录|未登陆|请(?:重新|先)?登[录陆]|拒绝|未授权|无权限|无效|超时|\b(?:fail(?:ed|ure)?|error|expired|forbidden|denied|unauthori[sz]ed|invalid|unauthenticated|not logged in|login required|session timeout)\b/i;
function checkStatus(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
  for (const [name, val] of Object.entries(obj)) {
    const k = name.toLowerCase().replace(/[-_]/g, '');
    const v = typeof val === 'object' ? '' : String(val).trim().toLowerCase();
    if (/^(?:success|issuccess|ok|isok|valid|isvalid|result|status)$/.test(k) && /^(?:false|no)$/.test(v)) fail(FAILED);
    if (/^(?:success|issuccess|ok|isok|valid|isvalid|loggedin|isloggedin|islogin)$/.test(k) && /^(?:0|false|no)$/.test(v)) fail(FAILED);
    if (/^(?:expired|isexpired|tokenexpired|iserror|haserror|needlogin|requirelogin|loginrequired)$/.test(k) && /^(?:true|1|yes)$/.test(v)) fail(FAILED);
    if (/^(?:error|errors|err)$/.test(k) && val != null && (typeof val === 'object'
      ? Object.keys(val).length : !/^(?:|0+|false|none|ok|success)$/.test(v))) fail(FAILED);
    if (/^(?:errcode|errorcode|errno|retcode)$/.test(k) && v && !/^(?:0+|200|ok|success)$/.test(v)) fail(FAILED);
    if (/^(?:code|ret|resultcode|status|statuscode|result)$/.test(k) && /^(?:-[1-9]\d*|[345]\d\d)$/.test(v)) fail(FAILED);
    if (/^(?:code|state|status|statuscode|success|result|message|msg|errmsg|errormsg|errormessage|reason|detail|description)$/.test(k)
      && FAILURE_TEXT.test(v.replace(/[_-]/g, ' '))) fail(FAILED);
  }
}
function readField(root, path) {
  let obj = root;
  for (const key of segments(path)) {
    checkStatus(obj);
    if (!obj || typeof obj !== 'object' || (Array.isArray(obj) && !/^\d+$/.test(key))
      || !Object.hasOwn(obj, key)) fail('接口缺少指定字段，请检查字段路径');
    obj = obj[key];
  }
  return obj;
}
function number(value, factor, max) {
  if (!Number.isFinite(value) || value < 0 || Object.is(value, -0) || value * factor > max) fail('接口数值无效或超出范围');
  return value * factor;
}
function usage(data, config) {
  const { successPath, successValue, path, unit, balancePath } = config;
  if (successPath) {
    const val = readField(data, successPath);
    if (!['string', 'number', 'boolean'].includes(typeof val) || String(val) !== successValue) fail(FAILED);
  }
  const result = { remainingGB: number(readField(data, path), UNIT[unit], 1e6) };
  if (balancePath) result.balanceYuan = number(readField(data, balancePath), 1, 1e8);
  return result;
}

export async function queryApi(config) {
  const normalized = normalizeApi(config);
  const url = new URL(normalized.url), controller = new AbortController();
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new ApiError('接口请求超时'));
      controller.abort();
    }, TIMEOUT_MS);
  });
  try {
    // Race DNS separately: a late answer after timeout must never send a key.
    const target = await Promise.race([resolveTarget(url.hostname), deadline]);
    const response = await Promise.race([request(url, normalized, target, controller.signal), deadline]);
    return usage(response, normalized);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    fail('接口连接失败，请检查网络和 HTTPS 证书');
  } finally { clearTimeout(timer); }
}
