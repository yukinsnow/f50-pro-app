'use strict';
// Offline browser test for the per-SIM SMS / HTTPS / carrier settings UI.
// All HTTP is mocked locally; no device, real SMS or external HTTPS is contacted.
// Run from project root: NODE_PATH=... CHROME=... node tests/flow-carrier-browser.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');
const root = path.resolve(process.argv[2] || '.');
const origin = 'http://flow-carrier.invalid';

const OPS = {
  cbn: { name: '中国广电', number: '10099', command: '', portal: 'https://www.10099.com.cn/' },
  cmcc: { name: '中国移动', number: '10086', command: 'CXLL', portal: 'https://www.10086.cn/' },
  cucc: { name: '中国联通', number: '10010', command: 'CXLL', portal: 'https://www.10010.com/' },
  ctcc: { name: '中国电信', number: '10001', command: '108', portal: 'https://www.189.cn/' },
  custom: { name: '其他 / 境外运营商', number: '', command: '', portal: '' },
};

async function run(browser, dir) {
  const folder = path.join(root, dir);
  const html = fs.readFileSync(path.join(folder, 'index.html'), 'utf8');
  const assets = new Set(['index.html', 'favicon.ico']);
  for (const [, file] of html.matchAll(/(?:src|href)=["']\/?([\w.-]+\.(?:js|css|svg|png|ico|json))[?"']/g)) assets.add(file);
  const api = html.match(/window\.API_ROOT\s*=\s*['"]([^'"]+)['"]/)?.[1];
  assert.equal(api, dir === 'public' ? '/api' : '/cgi-bin', `${dir}: API_ROOT`);
  const listFlow = api === '/api' ? '/api/flow' : '/cgi-bin/flow/list';
  const carrierPath = `${api}/flow/carrier`;

  const mock = {
    unknown: false,
    profile: { carrier: 'auto', sms: null },
    api: null,
    job: { status: 'idle' },
    polls: 0,
    flow: { source: 'carrierManual', carrier: 'cmcc', remainingGB: 10, liveRemainingGB: 9.5, sinceUsedMB: 512, at: Date.now() - 100000, balanceYuan: 20, meter: { ok: true, slot: '11', tagMatch: true }, meterSlot: '11', meterBase: 0 },
  };
  const posts = [], problems = [];
  let lastConfirmId = null;

  function simInfo() {
    const detected = mock.unknown ? null : 'cmcc';
    return { present: true, slot: '11', slotName: 'SIM 1', plmn: mock.unknown ? '46099' : '46000', detected, detectedName: detected ? OPS[detected].name : null, error: null };
  }
  function effective() { return mock.profile.carrier !== 'auto' ? mock.profile.carrier : simInfo().detected; }
  function publicApi() {
    if (!mock.api) return null;
    const { token, ...pub } = mock.api;
    return { ...pub, hasToken: Boolean(token) };
  }
  function buildSnap() {
    const sim = simInfo(), eff = effective(), preset = eff ? OPS[eff] : null;
    const sms = mock.profile.sms || { number: preset ? preset.number : '', command: preset ? preset.command : '', keyword: '', isCustom: false };
    return {
      ok: true, now: Date.now(), canEdit: true, sim,
      profile: {
        carrier: mock.profile.carrier, effectiveCarrier: eff, effectiveName: preset ? preset.name : null,
        sms: { ...sms, presetNumber: preset ? preset.number : '', presetCommand: preset ? preset.command : '' }, api: publicApi(),
      },
      presets: Object.keys(OPS).map(code => ({ code, name: OPS[code].name, number: OPS[code].number, command: OPS[code].command, portal: OPS[code].portal, verifiedSms: !['cbn', 'custom'].includes(code) })),
      job: mock.job, cbnReady: false,
    };
  }
  function reply(body) { return { status: 200, contentType: 'application/json', body: JSON.stringify(body) }; }

  const context = await browser.newContext({ viewport: { width: 390, height: 760 }, serviceWorkers: 'block' });
  try {
    await context.routeWebSocket('**/*', socket => { problems.push('unexpected WebSocket'); return socket.close(); });
    await context.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url()), name = url.pathname;
      const reject = reason => { problems.push(`${reason}: ${req.method()} ${name}`); return route.abort('blockedbyclient'); };
      if (url.origin !== origin) return reject('third party');
      if (/PRIVATE_TOKEN|SECRET-UI-TOKEN/.test(req.url() + JSON.stringify(req.headers()))) return reject('secret in request');
      if (req.method() === 'GET') {
        const file = name.slice(1) || 'index.html';
        if (assets.has(file)) {
          const local = path.join(folder, file);
          return fs.existsSync(local) ? route.fulfill({ path: local }) : route.fulfill({ status: 404 });
        }
        if (name === listFlow) return route.fulfill({ json: { ok: true, cbnReady: false, ...mock.flow } });
        if (name === carrierPath) return route.fulfill({ json: buildSnap() });
        if (['/api/status', '/api/data', '/api/roaming', '/api/netmode', '/api/clients', '/api/sim/list', '/api/sim', '/api/sms/list', '/api/esim/list', '/api/clients/list', '/api/phone/list', '/api/uu/list', '/api/speed/list', '/api/cells/list', '/version.json'].includes(name) || /^\/(api|cgi-bin)\/(status|data|roaming|netmode|clients|sim|sms|esim|phone|uu|speed|cells)(\/list)?$/.test(name)) return route.fulfill({ json: {} });
        return reject('unexpected GET');
      }
      if (req.method() !== 'POST' || name !== carrierPath) return reject('unexpected request');
      let b;
      try { b = JSON.parse(req.postData() || '{}'); } catch { return reject('bad JSON'); }
      posts.push(b);
      const eff = effective();
      if (b.action === 'saveCarrier') {
        const before = eff;
        mock.profile.carrier = b.carrier;
        if (effective() !== before) mock.profile.sms = null;
        return route.fulfill(reply(buildSnap()));
      }
      if (b.action === 'saveSms') {
        mock.profile.sms = { number: b.number, command: b.command, keyword: b.keyword || '', isCustom: true };
        return route.fulfill(reply(buildSnap()));
      }
      if (b.action === 'saveApi') {
        if (b.api === null) mock.api = null;
        else mock.api = { url: b.api.url, method: b.api.method || 'GET', body: b.api.method === 'POST' ? (b.api.body || '') : '', auth: b.api.auth || 'none', path: b.api.path, unit: b.api.unit || 'GB', balancePath: b.api.balancePath || '', successPath: b.api.successPath || '', successValue: b.api.successValue || '', token: (b.api.auth || 'none') === 'none' ? '' : (b.api.token || (mock.api && mock.api.url === b.api.url ? mock.api.token : '')) };
        return route.fulfill(reply(buildSnap()));
      }
      if (b.action === 'smsStart') {
        mock.profile.sms = { number: b.number, command: b.command, keyword: b.keyword || '', isCustom: true };
        mock.polls = 0;
        mock.job = { id: 'job-sms-1', status: 'waiting', method: 'sms', carrier: eff, number: b.number, command: b.command, keyword: b.keyword || '', expireAt: Date.now() + 120000 };
        return route.fulfill(reply({ ok: true, job: mock.job }));
      }
      if (b.action === 'smsPoll') {
        if (mock.job.status === 'waiting') {
          mock.polls++;
          mock.job = { id: 'job-sms-1', status: 'preview', method: 'sms', carrier: mock.job.carrier, expireAt: Date.now() + 300000, candidate: { id: 'cand-sms-1', remainingGB: 5.5, balanceYuan: null, source: 'carrierSms', method: 'sms', carrier: mock.job.carrier, carrierName: OPS[mock.job.carrier] ? OPS[mock.job.carrier].name : '其他 / 境外运营商', queryAt: Date.now(), receivedAt: Date.now(), expiresAt: Date.now() + 300000, reply: '您本月通用流量剩余 5.50 GB，请以官方为准。', forCurrentSim: true } };
        }
        return route.fulfill(reply(buildSnap()));
      }
      if (b.action === 'apiQuery') {
        mock.job = { id: 'job-api-1', status: 'preview', method: 'api', carrier: eff, expireAt: Date.now() + 300000, candidate: { id: 'cand-api-1', remainingGB: 7.25, balanceYuan: 3.5, source: 'carrierApi', method: 'api', carrier: eff, carrierName: OPS[eff] ? OPS[eff].name : '其他 / 境外运营商', queryAt: Date.now(), receivedAt: Date.now(), expiresAt: Date.now() + 300000, reply: null, forCurrentSim: true } };
        return route.fulfill(reply(buildSnap()));
      }
      if (b.action === 'confirm') {
        lastConfirmId = b.id;
        const c = mock.job.candidate;
        assert.equal(b.id, c.id);
        const f = { source: c.source, carrier: c.carrier, carrierName: OPS[c.carrier] ? OPS[c.carrier].name : '其他 / 境外运营商', remainingGB: c.remainingGB, liveRemainingGB: c.remainingGB, sinceUsedMB: 0, at: Date.now(), meter: { ok: true, slot: '11', tagMatch: true }, meterSlot: '11', meterBase: 0 };
        if (Number.isFinite(c.balanceYuan)) f.balanceYuan = c.balanceYuan;
        mock.flow = f; mock.job = { status: 'idle' };
        return route.fulfill(reply({ ok: true, ...f }));
      }
      if (b.action === 'cancel') { mock.job = { status: 'idle' }; return route.fulfill(reply(buildSnap())); }
      return route.fulfill({ status: 400, json: { error: 'unknown action' } });
    });

    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', e => problems.push(e.message));
    const el = s => page.locator(s);
    const card = re => el('#flowText').filter({ hasText: re }).waitFor();
    const sheetText = () => el('#sheetBody').innerText();

    await page.goto(`${origin}/#net`);
    await card(/9\.50\s*GB/);
    await el('#flowCard').click();
    await el('#flowSmsOpen').waitFor();
    assert.match(await sheetText(), /自动识别：中国移动（46000）/);
    assert.match(await sheetText(), /中国移动 · 手动校准/);

    // --- SMS: explicit send, waiting, preview, confirm ---
    await el('#flowSmsOpen').click();
    await el('#smsFlowNumber').waitFor();
    assert.equal(await el('#smsFlowNumber').inputValue(), '10086');
    assert.equal(await el('#smsFlowCommand').inputValue(), 'CXLL');
    const beforePosts = posts.length;
    await el('#smsFlowCommand').fill('');
    await el('#flowSmsSend').click();
    await page.waitForTimeout(200);
    assert.equal(posts.length, beforePosts, 'empty command must not send');
    await el('#smsFlowCommand').fill('CXLL');
    await el('#flowSmsSend').click();
    await el('#smsJobText').filter({ hasText: /等待运营商回复/ }).waitFor();
    assert.equal(posts.filter(p => p.action === 'smsStart').length, 1);
    assert.deepEqual(posts.find(p => p.action === 'smsStart'), { action: 'smsStart', number: '10086', command: 'CXLL', keyword: '' });
    await el('#flowJobConfirm').waitFor();
    const prevText = await sheetText();
    assert.match(prevText, /5\.50\s*GB/); assert.match(prevText, /通用流量剩余 5\.50 GB/);
    assert.equal(posts.some(p => p.action === 'confirm'), false, 'preview must not confirm');
    assert.equal(posts.filter(p => p.action === 'smsStart').length, 1, 'polling must not resend');
    assert.equal(mock.polls, 1);
    assert.equal(mock.flow.remainingGB, 10, 'flow unchanged before confirmation');
    await el('#smsFlowCommand').isDisabled().then(v => assert.equal(v, true, 'inputs locked during waiting/preview'));
    await el('#flowJobConfirm').click();
    await el('#flowNetOpen').waitFor();
    assert.equal(lastConfirmId, 'cand-sms-1');
    assert.match(await sheetText(), /剩余 5\.50 GB/);
    assert.match(await el('#flowText').innerText(), /5\.50 GB/);
    assert.match(await sheetText(), /中国移动 · 短信回复/);
    assert.equal(posts.filter(p => p.action === 'confirm').length, 1);

    // --- SMS cancel path returns to flow without writing ---
    await el('#flowSmsOpen').click();
    await el('#flowSmsSend').click();
    await el('#smsJobText').filter({ hasText: /等待运营商回复/ }).waitFor();
    await el('#flowJobCancel').click();
    await el('#flowSmsOpen').waitFor();
    assert.equal(posts.filter(p => p.action === 'cancel').length, 1);
    assert.equal(mock.flow.remainingGB, 5.5);

    // --- Settings: carrier override + custom SMS + HTTPS API with hidden token ---
    await el('#flowCarrierSettings').click();
    await el('#carrierSelect').waitFor();
    assert.equal(await el('#carrierSelect').inputValue(), 'auto');
    assert.equal(await el('#cfgSmsNumber').inputValue(), '10086');
    assert.equal(await el('#cfgSmsCommand').inputValue(), 'CXLL');
    await el('#cfgSmsCommand').fill('136');
    await el('#cfgSmsKeyword').fill('通用剩余');
    await el('#cfgSmsSave').click();
    await page.waitForFunction(() => document.querySelector('#carrierCfgError') && document.querySelector('#carrierCfgError').textContent === '');
    assert.equal(posts.filter(p => p.action === 'saveSms').pop().command, '136');
    await el('#carrierSelect').selectOption('ctcc');
    await el('#carrierSave').click();
    await page.waitForFunction(() => /手动选择：中国电信/.test((document.querySelector('#carrierSimLine') || {}).textContent || ''));
    await page.waitForFunction(() => document.querySelector('#cfgSmsNumber') && document.querySelector('#cfgSmsNumber').value === '10001');
    assert.equal(await el('#cfgSmsNumber').inputValue(), '10001', 'changing operator loads that operator preset');
    assert.equal(await el('#cfgSmsCommand').inputValue(), '108');
    assert.match(await sheetText(), /手动选择：中国电信/);
    await el('#apiUrl').fill('https://api.example.com/usage');
    await el('#apiPath').fill('data.left');
    await el('#apiUnit').selectOption('MB');
    await el('#apiAuth').selectOption('bearer');
    await el('#apiToken').fill('SECRET-UI-TOKEN');
    await el('#apiSave').click();
    await page.waitForFunction(() => /当前接口：https:\/\/api\.example\.com\/usage/.test(document.querySelector('#sheetBody').innerText));
    assert.equal(posts.filter(p => p.action === 'saveApi').pop().api.token, 'SECRET-UI-TOKEN');
    assert.ok(!(await sheetText()).includes('SECRET-UI-TOKEN'), 'token must not be rendered back');
    assert.match(await sheetText(), /密钥已保存/);
    assert.equal(await el('#apiToken').inputValue(), '', 'token field empty after save');
    assert.equal(mock.api.hasToken, undefined, 'fake private object not exposed');
    assert.equal(buildSnap().profile.api.token, undefined);

    // small-screen layout of settings form and flows
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 760 });
      const dims = await el('#sheetBody').evaluate(e => [e.clientWidth, e.scrollWidth]);
      assert.ok(dims[1] <= dims[0] + 1, `${dir} settings overflow at ${width}: ${dims}`);
    }
    await page.setViewportSize({ width: 390, height: 760 });

    // Back to flow, open net panel: manual override shown, portal link matches, API query works.
    await el('#carrierCfgBack').click();
    await el('#flowNetOpen').waitFor();
    assert.match(await sheetText(), /手动选择：中国电信/);
    await el('#flowNetOpen').click();
    await el('#flowApiQuery').waitFor();
    assert.equal(await el('#flowPortalLink').getAttribute('href'), 'https://www.189.cn/');
    await el('#flowApiQuery').click();
    await el('#flowJobConfirm').waitFor();
    const apiPreview = await sheetText();
    assert.match(apiPreview, /7\.25\s*GB/); assert.match(apiPreview, /3\.50/); assert.match(apiPreview, /手动选择：中国电信/);
    assert.equal(posts.filter(p => p.action === 'confirm').length, 1, 'API query must not write before confirm');
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 760 });
      const dims = await el('#sheetBody').evaluate(e => [e.clientWidth, e.scrollWidth]);
      assert.ok(dims[1] <= dims[0] + 1, `${dir} net panel overflow at ${width}: ${dims}`);
    }
    await page.setViewportSize({ width: 390, height: 760 });
    await el('#flowJobConfirm').click();
    await el('#flowNetOpen').waitFor();
    assert.match(await sheetText(), /剩余 7\.25 GB/);
    assert.match(await sheetText(), /¥3\.50/);
    assert.match(await sheetText(), /中国电信 · 联网接口/);
    assert.equal(lastConfirmId, 'cand-api-1');
    assert.match(await el('#flowText').innerText(), /7\.25 GB/);

    // --- Unknown SIM: user can still choose an operator and gets its presets ---
    mock.unknown = true; mock.profile.carrier = 'auto'; mock.profile.sms = null;
    await page.reload();
    await card(/7\.25\s*GB/);
    await el('#flowCard').click();
    await el('#flowSmsOpen').waitFor();
    assert.match(await sheetText(), /未能识别，请手动选择运营商/);
    await el('#flowSmsOpen').click();
    assert.equal(await el('#smsFlowNumber').inputValue(), '');
    assert.equal(await el('#smsFlowCommand').inputValue(), '');
    await el('#flowSmsSend').click(); // must not send with empty fields
    await page.waitForTimeout(200);
    assert.equal(posts.filter(p => p.action === 'smsStart').length, 2);
    await el('#flowSmsBack').click();
    await el('#flowCarrierSettings').click();
    await el('#carrierSelect').selectOption('cucc');
    await el('#carrierSave').click();
    await page.waitForFunction(() => document.querySelector('#cfgSmsNumber') && document.querySelector('#cfgSmsNumber').value === '10010');
    assert.equal(await el('#cfgSmsCommand').inputValue(), 'CXLL');
    assert.match(await sheetText(), /手动选择：中国联通/);

    assert.deepEqual(problems, [], `${dir}: unexpected requests or page errors`);
    console.log('PASS', dir, 'SMS preview/confirm/cancel, settings/API token, operator override, unknown SIM, layouts');
  } finally { await context.close(); }
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--no-sandbox', '--disable-background-networking', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND'] });
  try { for (const dir of ['public', 'device/www']) await run(browser, dir); }
  finally { await browser.close(); }
})().catch(e => { console.error('FAIL', e.stack || e.message); process.exit(1); });
