'use strict';

// NODE_PATH=/path/to/node_modules CHROME=/path/to/chrome node tests/cbn-flow-browser.cjs [stage]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');
const root = path.resolve(process.argv[2] || '.');
const origin = 'http://cbn-flow.invalid';
const hour = 3600000;

function response(timestamp = Date.now() - 1000) {
  return {
    status: '000000', ok: true, timestamp,
    data: { respCode: '000000', userData: {
      flow: 5.5 * 1048576, flowAll: 8 * 1048576, flowUserd: 2.5 * 1048576,
      fee: 1234, finBalance: '12.34'
    } }
  };
}

async function run(browser, dir, failWrite) {
  const folder = path.join(root, dir);
  const html = fs.readFileSync(path.join(folder, 'index.html'), 'utf8');
  const assets = new Set(['index.html', 'favicon.ico']);
  for (const [, file] of html.matchAll(/(?:src|href)=["']\/?([\w.-]+\.(?:js|css|svg|png|ico|json))[?"']/g)) {
    assets.add(file);
  }
  const api = html.match(/window\.API_ROOT\s*=\s*['"]([^'"]+)['"]/)?.[1];
  assert.equal(api, dir === 'public' ? '/api' : '/cgi-bin', `${dir}: API_ROOT`);
  const list = name => `${api}/${name}${api === '/cgi-bin' ? '/list' : ''}`;
  const submit = `${api}/flow/cbn`;
  const carrierPath = `${api}/flow/carrier`;
  const snapshot = { ok: true, now: Date.now(), canEdit: true,
    sim: { present: true, slot: '11', slotName: 'SIM 1', plmn: '46015', detected: 'cbn', detectedName: '中国广电', error: null },
    profile: { carrier: 'auto', effectiveCarrier: 'cbn', effectiveName: '中国广电',
      sms: { number: '10099', command: '', keyword: '', isCustom: false, presetNumber: '10099', presetCommand: '' }, api: null },
    presets: [{ code: 'cbn', name: '中国广电', number: '10099', command: '', portal: 'https://www.10099.com.cn/', verifiedSms: false }],
    job: { status: 'idle' }, cbnReady: true };
  const reads = new Map([
    ['/version.json', {}], [`${api}/status`, {}], [`${api}/data`, {}],
    [`${api}/roaming`, {}], [`${api}/netmode`, {}], [list('clients'), { clients: [] }],
    [list('sim'), { slots: [] }], [list('esim'), {}], [list('sms'), { items: [], unread: 0 }]
  ]);
  const meter = { meterSlot: '11', meter: { ok: true, slot: '11' } };
  let state = { ...meter, ok: true, source: 'cbnManual', at: Date.now() - hour,
    remainingGB: 6.75, liveRemainingGB: 6.25, sinceUsedMB: 512, meterBase: 0, balanceYuan: 9.87 };
  const before = /6\.25\s*GB[\s\S]*余额\s*[¥￥]?\s*9\.87/;
  const after = /5\.50?\s*GB[\s\S]*余额\s*[¥￥]?\s*12\.34/;
  const posts = [], problems = [];
  let expected, confirmed = false;
  const context = await browser.newContext({ viewport: { width: 390, height: 760 }, serviceWorkers: 'block' });
  try {
    // No passthrough, including popups, background reads, SMS sends and other origins.
    await context.routeWebSocket('**/*', socket => {
      problems.push('unexpected WebSocket');
      return socket.close();
    });
    await context.route('**/*', route => {
      const req = route.request(), url = new URL(req.url()), name = url.pathname;
      const reject = reason => {
        problems.push(`${reason}: ${req.method()} ${name}`);
        return route.abort('blockedbyclient');
      };
      if (url.origin !== origin) return reject('third party');
      if (/PRIVATE_TEST_/.test(req.url() + JSON.stringify(req.headers()))) return reject('privacy leak');
      if (req.method() === 'GET') {
        const file = name.slice(1) || 'index.html';
        if (assets.has(file)) {
          const local = path.join(folder, file);
          return fs.existsSync(local) ? route.fulfill({ path: local }) : route.fulfill({ status: 404 });
        }
        if (url.search && !/^\?_=\d+$/.test(url.search)) return reject('unexpected query');
        if (name === list('flow')) return route.fulfill({ json: state });
        if (name === carrierPath) return route.fulfill({ json: snapshot });
        if (reads.has(name)) return route.fulfill({ json: reads.get(name) });
      }
      if (req.method() !== 'POST' || name !== submit || url.search) return reject('unexpected request');
      if (!confirmed) return reject('submitted before confirmation');
      if (!/^application\/json\b/i.test(req.headers()['content-type'] || '')) return reject('not JSON');
      try { posts.push(JSON.parse(req.postData())); } catch { return reject('invalid body'); }
      if (failWrite) return route.fulfill({ status: 503, json: { ok: false, error: '模拟写入失败' } });
      state = { ...meter, ok: true, source: 'cbnApi', at: expected.timestamp,
        remainingGB: 5.5, liveRemainingGB: 5.5, balanceYuan: 12.34 };
      return route.fulfill({ json: state });
    });

    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', e => problems.push(e.message));
    const el = selector => page.locator(selector);
    const card = pattern => el('#flowText').filter({ hasText: pattern }).waitFor();
    const error = () => el('#cbnError').filter({ hasText: /\S/ }).waitFor();
    const unchanged = async () => {
      assert.deepEqual(problems, []);
      assert.deepEqual(posts, []);
      assert.match(await el('#flowText').innerText(), before);
    };
    const openImport = async raw => {
      await el('#flowNetOpen').click();
      await el('#cbnImport').click();
      await el('textarea#cbnJson').fill(raw);
      await el('#cbnPreview').click();
    };
    const reopenFlow = async () => {
      await el('#sheetBack').click();
      await el('#sheet').waitFor({ state: 'hidden' });
      await el('#flowCard').click();
      await el('#flowNetOpen').waitFor();
    };

    await page.goto(`${origin}/#net`);
    await card(before);
    await unchanged();
    await el('#flowCard').click();
    if (!failWrite) {
      await el('#cbnCal').click();
      assert.equal(await el('#cbnLeft').inputValue(), '6.25');
      assert.equal(await el('#cbnBal').inputValue(), '9.87');
      await el('#cbnBack').click();
      const good = response();
      const invalid = ['{broken', JSON.stringify({ ...good, status: '999999' }),
        JSON.stringify({ ...good, ok: false }),
        JSON.stringify({ ...good, data: { ...good.data, respCode: '999999' } }),
        JSON.stringify(response(Date.now() - hour))];
      for (const raw of invalid) {
        await openImport(raw);
        await error();
        assert.equal(await el('#cbnApply:visible:enabled').count(), 0, 'invalid preview can be applied');
        await unchanged();
        // Reopen so an earlier validation message cannot satisfy the next case.
        await reopenFlow();
      }
    }

    expected = response();
    const raw = structuredClone(expected);
    raw.token = 'PRIVATE_TEST_TOKEN';
    raw.data.mobile = 'PRIVATE_TEST_PHONE';
    raw.data.userData.realName = 'PRIVATE_TEST_NAME';
    raw.data.userData.cardNo = 'PRIVATE_TEST_CARD';
    await openImport(JSON.stringify(raw));
    const apply = el('#cbnApply');
    await apply.click({ trial: true });
    const text = await el('#sheetBody').innerText();
    assert.match(text, /\b5\.50?\b/);
    assert.match(text, /12\.34/);
    await unchanged();

    confirmed = true;
    // Both activations run in the same JS task, before any fetch response can be handled.
    await apply.evaluate(button => { button.click(); button.click(); });
    if (failWrite) {
      await error();
      assert.match(await el('#flowText').innerText(), before, 'failed write changed the home card');
    } else {
      await card(after);
    }
    assert.deepEqual(posts, [expected], 'expected one allowlisted JSON body');
    assert.deepEqual(problems, []);
    confirmed = false;
    await page.reload();
    await card(failWrite ? before : after);
    assert.deepEqual(posts, [expected], 'unexpected repeat write');
    assert.deepEqual(problems, []);
    console.log('PASS', dir, failWrite ? 'write failure' : 'manual / validation / import');
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME || '/usr/bin/chromium',
    args: ['--no-sandbox', '--disable-background-networking', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND']
  });
  try {
    for (const dir of ['public', 'device/www']) {
      await run(browser, dir, false);
      await run(browser, dir, true);
    }
  } finally {
    await browser.close();
  }
})().catch(error => { console.error('FAIL', error); process.exitCode = 1; });
