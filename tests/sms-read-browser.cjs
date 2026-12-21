// NODE_PATH=/path/to/node_modules node --test tests/sms-read-browser.cjs
// No server or device: only these local assets and synthetic responses are allowed.
'use strict';
const { before, after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright-core');

const origin = 'http://f50.invalid';
const assets = new Set(['/index.html', '/style.css', '/app.js', '/reef.js', '/icon.svg', '/favicon.ico', '/manifest.json']);
const target = '13800000001';
const other = '10010';
const items = [
  { id: 47, from: target, direction: 'received', read: false, body: 'newer' },
  { id: 39, from: other, direction: 'received', read: false, body: 'another thread' },
  { id: 35, from: target, direction: 'sent', read: false, body: 'outgoing' },
  { id: 21, from: target, direction: 'received', read: true, body: 'already read' },
  { id: 12, from: '+86' + target, direction: 'received', read: false, body: 'older' },
].map(m => ({ ...m, time: 1700000000000 + m.id * 1000 }));

let browser;
before(async () => {
  browser = await chromium.launch({ args: [
    '--disable-background-networking', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND',
  ] });
});
after(async () => { await browser?.close(); });

for (const root of ['/api', '/cgi-bin']) {
  const cgi = root === '/cgi-bin';
  const list = name => `${root}/${name}${cgi ? '/list' : ''}`;
  const read = `${root}/sms/read`;
  const startup = new Set(['/version.json', `${root}/roaming`, `${root}/data`, `${root}/status`,
    `${root}/netmode`, list('clients'), list('sim'), list('flow')]);

  async function smsPage(t, getList, postRead) {
    const page = await browser.newPage({ offline: true, serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(2500);
    page.setDefaultNavigationTimeout(10000);
    const unexpected = [];
    t.after(async () => {
      await page.close();
      assert.deepEqual(unexpected, [], 'unexpected network request or page error');
    });
    page.on('pageerror', err => unexpected.push(err.message));
    // Select the same root as the device build without rewriting index.html or app.js.
    if (cgi) await page.addInitScript(() => Object.defineProperty(window, 'API_ROOT', { value: '/cgi-bin' }));
    await page.context().route('**/*', async route => {
      const req = route.request();
      const url = new URL(req.url());
      const p = url.pathname === '/' ? '/index.html' : url.pathname;
      if (url.origin === origin && req.method() === 'GET') {
        if (assets.has(p)) return route.fulfill({ path: path.join(__dirname, '../public', p) });
        if (startup.has(p)) return route.fulfill({ json: { ok: true, items: [] } });
        if (p === list('sms')) return route.fulfill({ json: await getList(req) });
      }
      if (url.origin === origin && req.method() === 'POST' && p === read && postRead) {
        return route.fulfill({ json: await postRead(req) });
      }
      unexpected.push(`${req.method()} ${url.origin}${p}`);
      return route.abort();
    });
    return page;
  }

  describe(list('sms'), { concurrency: 3 }, () => {
    for (const scenario of ['list and refresh only', 'open', 'back before POST completes', 'write failure']) {
      it(scenario, async t => {
        const fail = scenario === 'write failure';
        const fastBack = scenario === 'back before POST completes';
        const allowWrite = Promise.withResolvers();
        const allowStaleList = Promise.withResolvers();
        const writes = [], pendingLists = [];
        let saved = false, lists = 0;
        t.after(() => {
          allowWrite.resolve();
          allowStaleList.resolve();
        });
        const page = await smsPage(t, async req => {
          lists++;
          const snapshot = { ok: true, unread: saved ? 1 : 3, items: saved
            ? items.map(m => [12, 47].includes(m.id) ? { ...m, read: true } : m) : items };
          // A GET issued by Back while the POST is pending may finish *after* the write.
          if (fastBack && writes.length && !saved) {
            pendingLists.push(req);
            await allowStaleList.promise;
          }
          return snapshot;
        }, async req => {
          writes.push(req);
          await allowWrite.promise;
          saved = !fail;
          return fail ? { ok: false, error: '写入失败' } : { ok: true, unread: 1 };
        });

        const badge = page.locator('#smsText');
        const thread = number => page.locator('.sms-thread').filter({ hasText: number });
        const back = page.locator('#smsBack');
        await page.goto(`${origin}/#sms`);
        await thread(target).waitFor();
        assert.equal(await badge.textContent(), '3 条未读短信');
        assert.match(await thread(target).textContent(), /2 未读/);
        assert.equal(writes.length, 0, 'opening the SMS list must not mark anything read');
        if (scenario === 'list and refresh only') {
          const previous = lists;
          await page.locator('#smsRefresh').click();
          await thread(target).waitFor();
          await page.waitForLoadState('networkidle');
          assert.ok(lists > previous);
          assert.equal(writes.length, 0, 'refreshing the SMS list must not mark anything read');
          assert.equal(await badge.textContent(), '3 条未读短信');
          return;
        }

        // Detect a transient rollback even if a later background refresh repairs the count.
        const history = await badge.evaluateHandle(el => {
          const values = [el.textContent];
          new MutationObserver(() => values.push(el.textContent)).observe(el, { childList: true, subtree: true, characterData: true });
          return values;
        });

        const [request] = await Promise.all([
          page.waitForRequest(r => r.method() === 'POST' && r.url() === origin + read)
            .catch(() => assert.fail(`opening the conversation did not send POST ${read}`)),
          thread(target).click(),
        ]);
        await back.waitFor();
        assert.deepEqual((await page.locator('.sms-detail').allTextContents()).sort(),
          ['already read', 'newer', 'older', 'outgoing']);
        assert.match(request.headers()['content-type'] || '', /^application\/json\b/i);
        const body = request.postDataJSON();
        assert.deepEqual(Object.keys(body), ['ids']);
        assert.deepEqual(body.ids.sort((a, b) => a - b), [12, 47], 'only displayed unread received IDs, as numbers');
        if (fastBack) await back.click();
        allowWrite.resolve();
        await (await request.response()).finished();
        if (fail) {
          await page.locator('#toast.show').filter({ hasText: /失败/ }).waitFor();
          assert.equal(await badge.textContent(), '3 条未读短信', 'failed writes must not clear the badge');
        } else {
          await page.waitForFunction(() => document.querySelector('#smsText').textContent === '1 条未读短信');
        }
        allowStaleList.resolve();
        for (const req of pendingLists) await (await req.response())?.finished(); // cancellation is also valid
        if (!fastBack) await back.click();
        await thread(target).waitFor();
        await page.waitForLoadState('networkidle');
        const checkList = async () => {
          assert.equal(await badge.textContent(), `${fail ? 3 : 1} 条未读短信`);
          assert.equal(await thread(target).evaluate(el => el.classList.contains('unread')), fail);
          assert.equal((await thread(target).textContent()).includes('未读'), fail);
          assert.match(await thread(other).textContent(), /1 未读/);
        };
        await checkList();
        const previous = lists;
        await page.locator('#smsRefresh').click();
        await thread(target).waitFor();
        assert.ok(lists > previous, 'refresh must refetch the list');
        await checkList();
        if (!fail) {
          await thread(target).click();
          await back.waitFor();
          await page.waitForLoadState('networkidle');
        }
        const counts = await history.jsonValue();
        if (fail) assert.ok(counts.every(s => s === '3 条未读短信'), `false success: ${counts}`);
        else assert.ok(!counts.slice(counts.indexOf('1 条未读短信')).includes('3 条未读短信'), `stale count: ${counts}`);
        assert.equal(writes.length, 1, 'no write on returning, refreshing or reopening a read thread');
      });
    }

    it('mark all: disabled when only read or sent messages exist', async t => {
      const page = await smsPage(t, () => ({ ok: true, unread: 0, items: items.filter(m => m.read || m.direction === 'sent') }));
      await page.goto(`${origin}/#sms`);
      await page.locator('.sms-thread').waitFor();
      assert.ok(await page.locator('#smsMarkAll').isVisible(), 'mark all button missing from the list');
      assert.ok(await page.locator('#smsMarkAll').isDisabled());
    });

    for (const scenario of ['arrival during POST', 'failure and retry', '101 unread messages']) {
      it(`mark all: ${scenario}`, async t => {
        const arrival = scenario === 'arrival during POST';
        const retry = scenario === 'failure and retry';
        const extra = Array.from({ length: scenario === '101 unread messages' ? 98 : 0 }, (_, i) => 100 + i);
        const expected = [12, 39, 47, ...extra];
        const inbox = [...items.map(m => ({ ...m })), ...extra.map(id => ({ ...items[0], id }))];
        const unread = () => inbox.filter(m => m.direction === 'received' && !m.read).length;
        const writes = [], allowWrite = Promise.withResolvers();
        t.after(() => allowWrite.resolve());
        const page = await smsPage(t, () => ({ ok: true, items: inbox, unread: unread() }), async req => {
          writes.push(req);
          await allowWrite.promise;
          if (retry && writes.length === 1) return { ok: false, error: '写入失败' };
          const ids = req.postDataJSON().ids;
          for (const m of inbox) if (ids.includes(m.id)) m.read = true;
          return { ok: true, unread: unread() };
        });
        const button = page.locator('#smsMarkAll');
        const checkList = async (a, b) => {
          const count = a + b;
          await page.locator('.sms-thread').first().waitFor();
          assert.ok(await button.isVisible(), 'mark all button missing from the list');
          assert.equal(await button.isDisabled(), count === 0);
          assert.equal(await page.locator('#smsText').textContent(), count ? `${count} 条未读短信` : '无未读短信');
          for (const [number, n] of [[target, a], [other, b]]) {
            const row = page.locator('.sms-thread').filter({ hasText: number });
            assert.equal(await row.evaluate(el => el.classList.contains('unread')), n > 0);
            assert.equal((await row.textContent()).match(/\d+ 未读/)?.[0], n ? `${n} 未读` : undefined);
          }
        };
        const checkWrites = requests => {
          if (!extra.length) assert.equal(requests.length, 1, 'one POST per tap');
          const ids = requests.flatMap(req => {
            assert.match(req.headers()['content-type'] || '', /^application\/json\b/i);
            const body = req.postDataJSON();
            assert.deepEqual(Object.keys(body), ['ids']);
            assert.ok(Array.isArray(body.ids) && body.ids.length > 0 && body.ids.length <= 100);
            return body.ids;
          });
          assert.deepEqual(ids.sort((a, b) => a - b), expected, 'only unread received IDs at tap time, exactly once');
        };

        await page.goto(`${origin}/#sms`);
        await checkList(2 + extra.length, 1);
        assert.equal(writes.length, 0);
        const [request] = await Promise.all([
          page.waitForRequest(r => r.method() === 'POST' && r.url() === origin + read), button.click(),
        ]);
        assert.ok(await button.isDisabled(), 'prevent double taps during POST');
        await button.evaluate(el => el.click()); // A Playwright click would wait for re-enable.
        if (arrival) inbox.unshift({ ...items[0], id: 50, time: items[0].time + 1000, body: 'arrived during POST' });
        allowWrite.resolve();
        await (await request.response()).finished();
        if (retry) {
          await page.locator('#smsMarkAll:enabled').waitFor();
          await checkList(2, 1);
          checkWrites(writes);
          await button.click();
        }
        if (arrival) await page.locator('.sms-thread.unread').filter({ hasText: 'arrived during POST' }).waitFor();
        else await page.locator('.sms-thread.unread').first().waitFor({ state: 'detached' });
        await page.waitForLoadState('networkidle');
        await checkList(arrival ? 1 : 0, 0);
        checkWrites(retry ? writes.slice(1) : writes);
      });
    }
  });
}
