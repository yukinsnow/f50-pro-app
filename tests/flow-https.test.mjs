import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import dns from 'node:dns/promises';
import https from 'node:https';
import os from 'node:os';
import { normalizeApi, publicApi, queryApi } from '../device/flow-https.mjs';

const url = 'https://api.example.com/usage';
const config = { url, method: 'GET', body: '', auth: 'none', token: '', path: 'data.plans[0].left',
  unit: 'GB', balancePath: '', successPath: '', successValue: '' };
const mockKey = 'test_key_42';
const privateConfig = { ...config, auth: 'bearer', token: mockKey };
const address = '93.184.216.34';
const sample = { code: 0, data: { plans: [{ left: 2048 }], money: 12.35 } };
const json = value => ({ bytes: Buffer.from(JSON.stringify(value)) });

// Every test invoking queryApi replaces both I/O boundaries before the call.
// Keep the defaults deterministic even when the host has a proxy or public IP.
function offline(t) {
  const io = { dns: [], requests: [], record: [{ address, family: 4 }], reply: json(sample), local: {} };
  t.mock.method(os, 'networkInterfaces', () => io.local);
  t.mock.method(dns, 'lookup', async (...args) => {
    io.dns.push(args);
    if (io.dnsError) throw io.dnsError;
    return io.record;
  });
  t.mock.method(https, 'request', (opts, respond) => {
    const req = new EventEmitter();
    req.end = body => {
      io.requests.push({ opts, body });
      if (io.error) return req.emit('error', io.error);
      const { statusCode = 200, headers = { 'content-type': 'application/json' }, bytes, chunks, complete = true } = io.reply;
      const res = io.response = Object.assign(Readable.from(chunks ?? [bytes]), { statusCode, headers, complete });
      respond(res);
    };
    return req;
  });
  return io;
}

test('public configuration is allowlisted, not a copy of saved credentials', () => {
  assert.deepEqual(normalizeApi({ url, path: config.path }), config);
  assert.equal(publicApi(), null);
  assert.equal(publicApi({ ...privateConfig, url: url + '?token=bad' }), null);
  const safe = publicApi({ ...privateConfig, secret: 'extra', headers: { authorization: mockKey } });
  assert.equal(safe.hasToken, true);
  assert.equal('token' in safe, false);
  assert.equal('secret' in safe, false);
  assert.equal(JSON.stringify(safe).includes(mockKey), false);
  assert.deepEqual(normalizeApi(safe, privateConfig), privateConfig);
  assert.equal(normalizeApi({ ...privateConfig, token: '' }, privateConfig).token, mockKey);
  assert.equal(normalizeApi({ ...privateConfig, auth: 'none' }, privateConfig).token, '');
  for (const update of [{ auth: 'key' }, { url: url + '2' }, { url: 'https://api.example.com/other' },
    { url: 'https://other.example.com/usage' }]) {
    assert.throws(() => normalizeApi({ ...safe, ...update, token: '' }, privateConfig), /密钥/);
  }
  for (const token of ['', 'aa\r\nOther:foo', ' x', '密钥', 'a'.repeat(4097)]) {
    assert.throws(() => normalizeApi({ ...privateConfig, token }), /密钥|长度/);
  }
});

test('reject userinfo, any URL params, credential aliases in POST JSON, and visible token copies', () => {
  const post = body => normalizeApi({ ...privateConfig, body, method: 'POST' });
  for (const suffix of ['?plan=mobile', '?a=1&b=2', '?', '?token=bad']) {
    assert.throws(() => normalizeApi({ ...config, url: url + suffix }), /密钥/);
  }
  for (const key of ['key', 'X-API-Key', 'Access_Token', 'api.secret', 'password', 'authorization', 'pwd',
    'cookie', 'sessionId', 'client_secret', 'jwt', 'appKey', 'sign', '密钥', 'passphrase']) {
    assert.throws(() => post(JSON.stringify({ query: [{ [key]: 'mock' }] })), /独立密钥栏/);
  }
  for (const value of ['https://a:b@api.example.com/', 'https://@api.example.com/', 'https://api.example.com/apiKey/credential']) {
    assert.throws(() => normalizeApi({ ...privateConfig, url: value }), /独立密钥栏/);
  }
  assert.throws(() => post('{"a":"Bearer other"}'), /独立密钥栏/);
  assert.throws(() => post(JSON.stringify({ query: mockKey })), /独立密钥栏/);
  assert.equal(post('{"plan":"hidden","plan":"ok"}').body, '{"plan":"ok"}');
});

test('a saved key is not publishable as a different visible field or nested string credential', () => {
  assert.equal(publicApi({ ...privateConfig, successPath: 'code', successValue: mockKey }), null);
  assert.throws(() => normalizeApi({ ...config, url: `https://other.example.com/?v=${mockKey}` }, privateConfig), /密钥/);
  assert.throws(() => normalizeApi({ ...config, method: 'POST', body: JSON.stringify({ data: '{"pwd":"hidden"}' }) }), /密钥/);
  assert.throws(() => normalizeApi({ ...config, url: `${url}&X-Auth=hidden` }), /密钥/);
});

test('only HTTPS domain names on 443; no IP literals, numeric fallbacks or special-use domains', () => {
  for (const bad of ['http://api.example.com', 'https://api.example.com:8443', 'https://api.example.com#x',
    'https://127.1', 'https://0177.0.0.1', 'https://2130706433', 'https://0x7f000001', 'https://8.8.8.8',
    'https://[::1]', 'https://[2606:4700:4700::1111]', 'https://foo', 'https://localhost.', 'https://box.local',
    'https://x.localhost.com', 'https://metadata.google.internal', 'https://192.168.0.1/', 'https://%31.2.3.4',
    'https://foo.123', 'https://api.example.com\\foo', 'https:///api.example.com']) {
    assert.throws(() => normalizeApi({ ...config, url: bad }), /HTTPS/);
  }
  assert.equal(normalizeApi({ ...config, url: 'https://API.Example.Com:443/' }).url, 'https://api.example.com/');
});

test('strict config schema, JSON object only, no script or prototype paths', () => {
  for (const patch of [{ method: 'DELETE' }, { auth: 'cookie' }, { unit: '__proto__' }, { path: '' },
    { body: '{}' }, { successPath: 'code' }, { successValue: '200' }, { balancePath: 'data[]' }, { path: 42 }]) {
    assert.throws(() => normalizeApi({ ...config, ...patch }));
  }
  for (const body of ['null', '[]', '1', 'new Date()', '{"a":1e999}', '{"__proto__":{}}',
    '{"x":"' + 'x'.repeat(16384) + '"}', '{"x":' + '['.repeat(30) + '0' + ']'.repeat(30) + '}']) {
    assert.throws(() => normalizeApi({ ...config, method: 'POST', body }));
  }
  for (const path of ['data._x()', '__proto__', 'data.prototype.x', 'constructor.foo', 'data[0]field',
    'data.[0]', '.x', 'a..b', 'a.01', 'a[0x1]', 'a[9999999]', 'a[-1]', 'a["b"]', '$.x', 'a;1+1']) {
    assert.throws(() => normalizeApi({ ...config, path }), /路径/);
  }
});

test('deny any nonpublic answer including mixed sets, local addresses and IPv6 transition ranges', async t => {
  const io = offline(t);
  io.local = { nic: [{ family: 'IPv4', address: '1.2.3.4' }, { family: 'IPv6', address: '2606:4700:4700::1001' }] };
  for (const ip of ['0.0.0.0', '10.0.0.1', '100.100.100.200', '127.1.2.3', '169.254.169.254', '172.31.0.1',
    '192.168.100.1', '192.0.0.1', '192.88.99.1', '198.18.0.2', '198.51.100.1', '203.0.113.1', '224.1.1.2',
    '255.255.255.255', '168.63.129.16', '1.2.3.4', '::', '::1', '::ffff:8.8.8.8', '64:ff9b::7f00:1', 'fc00::1',
    'fe80::1', 'ff02::1', '2001:db8::1', '2001::1', '2002:7f00:1::', '3fff::1', '2606:4700:4700::1001',
    '2606:4700:4700::1%eth0', 'not-an-ip']) {
    io.record = [{ address, family: 4 }, { address: ip, family: ip.includes(':') ? 6 : 4 }];
    await assert.rejects(queryApi(privateConfig), /公网域名/, ip);
  }
  io.record = [];
  await assert.rejects(queryApi(config), /解析/);
  io.record = [{ address: '::1', family: 4 }];
  await assert.rejects(queryApi(config), /公网/);
  await assert.rejects(queryApi({ ...config, url: 'http://localhost' }), /HTTPS/);
  assert.equal(io.requests.length, 0);
});

test('DNS pin, fixed SNI, verified original certificate name, no proxy, cookie, redirect or body on GET', async t => {
  const io = offline(t);
  assert.deepEqual(await queryApi({ ...privateConfig, unit: 'MB', balancePath: 'data.money',
    successPath: 'code', successValue: '0' }), { remainingGB: 2, balanceYuan: 12.35 });
  assert.deepEqual(io.dns, [['api.example.com.', { all: true, order: 'verbatim' }]]);
  const [{ opts, body }] = io.requests;
  assert.equal(opts.hostname, address);
  assert.equal(opts.port, 443);
  assert.equal(opts.headers.Host, 'api.example.com');
  assert.equal(opts.servername, 'api.example.com');
  assert.equal(opts.path, '/usage');
  assert.equal(opts.rejectUnauthorized, true);
  assert.equal(opts.agent, false);
  assert.equal(opts.checkServerIdentity(address, { subjectaltname: 'DNS:api.example.com' }), undefined);
  assert.ok(opts.checkServerIdentity(address, { subjectaltname: 'DNS:attacker.example.com' }) instanceof Error);
  assert.equal(opts.headers.Authorization, `Bearer ${mockKey}`);
  assert.equal(opts.headers['X-API-Key'], undefined);
  assert.equal(opts.headers.Cookie, undefined);
  assert.equal(body, undefined);
  io.reply = { statusCode: 302, headers: { location: 'https://other.example.com/', 'set-cookie': 'sid=private' } };
  await assert.rejects(queryApi(privateConfig), /未成功/);
  assert.equal(io.requests.length, 2);
});

test('POST JSON with X-API-Key, IPv6 and array root; subsequent anonymous requests have no auth or cookie', async t => {
  const io = offline(t);
  io.record = [{ address: '2606:4700:4700::1111', family: 6 }];
  io.reply = { ...json([{ 流量: [0.5] }]), headers: { 'content-type': 'application/vnd.usage+json; charset=UTF-8', 'set-cookie': 'id=x' } };
  const post = { ...privateConfig, method: 'POST', body: '{ "套餐": 1 }', auth: 'key', path: '[0].流量.0' };
  assert.deepEqual(await queryApi(post), { remainingGB: 0.5 });
  const [{ opts, body }] = io.requests;
  assert.equal(opts.hostname, io.record[0].address);
  assert.equal(opts.family, 6);
  assert.equal(opts.headers['X-API-Key'], mockKey);
  assert.equal(opts.headers.Authorization, undefined);
  assert.equal(opts.headers['Content-Length'], Buffer.byteLength(body));
  assert.deepEqual(JSON.parse(body), { 套餐: 1 });
  await queryApi({ ...config, path: '0.流量[0]' });
  assert.doesNotMatch(JSON.stringify(io.requests[1].opts.headers), /cookie|key|authorization/i);
});

test('all units convert to GiB with zero preserved; optional balance and success markers', async t => {
  const io = offline(t);
  const inputs = { B: 2 ** 30, KB: 2 ** 20, MB: 1024, GB: 1, TB: 1 / 1024, MB10: 1073.741824, GB10: 1.073741824 };
  for (const [unit, left] of Object.entries(inputs)) {
    io.reply = json({ data: { plans: [{ left }] } });
    assert.equal((await queryApi({ ...config, unit })).remainingGB, 1, unit);
  }
  io.reply = json({ success: true, detail: { count: 0, balance: 0 } });
  assert.deepEqual(await queryApi({ ...config, path: 'detail.count', successPath: 'success', successValue: 'true',
    balancePath: 'detail.balance' }), { remainingGB: 0, balanceYuan: 0 });
});

test('invalid numbers, missing fields, bad success conditions and obvious error states fail closed', async t => {
  const io = offline(t);
  for (const left of [null, true, false, -1, 1000001, '1GB', '0.5', '12', '0', ' 1', '01', '1e3', '0xff', '1.2.3', '', 'Infinity', [], {}, [1]]) {
    io.reply = json({ left });
    await assert.rejects(queryApi({ ...config, path: 'left' }), /数值/);
  }
  io.reply = { bytes: Buffer.from('{"left":1e400}') };
  await assert.rejects(queryApi({ ...config, path: 'left' }), /数值/);
  io.reply = json({ ...sample, balance: -0.1 });
  await assert.rejects(queryApi({ ...config, balancePath: 'balance' }), /数值/);
  await assert.rejects(queryApi({ ...config, path: 'data.plans.length' }), /缺少/);
  await assert.rejects(queryApi({ ...config, path: 'data.toString' }), /缺少/);
  await assert.rejects(queryApi({ ...config, successPath: 'code', successValue: '200' }), /失败/);
  for (const patch of [{ success: false }, { ok: '0' }, { status: 'error' }, { isExpired: true }, { error: { code: 42 } },
    { code: 401 }, { retCode: 1001 }, { errCode: 1001 }, { message: '密钥已过期' }, { msg: 'access_token_expired' }, { isLogin: false },
    { needLogin: 1 }, { state: 'failed' }, { ret: -1 }, { data: { ...sample.data, success: false } }]) {
    io.reply = json({ ...sample, ...patch });
    await assert.rejects(queryApi(config), /失败|过期/);
  }
});

test('reject unsupported, broken, incomplete or oversized replies; do not reflect remote data or network errors', async t => {
  const io = offline(t);
  const sensitive = `remote error ${mockKey} ${url}`;
  const safe = e => e instanceof Error && !e.message.includes(mockKey) && !e.message.includes(url) && /[\u4e00-\u9fff]/.test(e.message);
  for (const reply of [{ statusCode: 403, bytes: Buffer.from(sensitive) }, { bytes: Buffer.from(sensitive) },
    { ...json(sample), headers: { 'content-type': 'text/html' } }, { ...json(sample), complete: false },
    { ...json(sample), headers: { 'content-encoding': 'gzip' } }, { ...json(sample), headers: { 'content-length': '262145' } },
    { chunks: [Buffer.alloc(131072, 32), Buffer.alloc(131072, 32), json(sample).bytes] },
    { bytes: Buffer.concat([Buffer.from('{"data":{"plans":[{"left":1}]},"x":"'), Buffer.from([255]), Buffer.from('"}')]) }]) {
    io.reply = reply;
    await assert.rejects(queryApi(privateConfig), safe);
    assert.ok(io.response.destroyed);
  }
  io.error = new Error(sensitive);
  await assert.rejects(queryApi(privateConfig), safe);
  io.dnsError = new Error(sensitive);
  await assert.rejects(queryApi(privateConfig), safe);
});

test('total deadline includes DNS; late DNS cannot make a request', async t => {
  const io = offline(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const late = Promise.withResolvers();
  io.record = late.promise;
  const pending = queryApi(privateConfig);
  t.mock.timers.tick(8100);
  await assert.rejects(pending, /超时/);
  late.resolve([{ address, family: 4 }]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(io.requests.length, 0);
});

test('total deadline aborts a stalled response, even with no socket activity', async t => {
  const io = offline(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const delayed = Promise.withResolvers();
  io.reply = { chunks: [delayed.promise] };
  const pending = queryApi(privateConfig);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(io.requests.length, 1);
  t.mock.timers.tick(8100);
  await assert.rejects(pending, /超时/);
  assert.equal(io.requests[0].opts.signal.aborted, true);
  delayed.resolve(json(sample).bytes);
});
