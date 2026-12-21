'use strict';
/*
 * 生成项目展示用的脱敏截图（全部使用合成数据，不访问真实设备/账号）。
 * 运行：
 *   NODE_PATH=/path/to/node_modules CHROME=/path/to/chrome node scripts/capture-showcase.cjs
 */
const { chromium } = require('playwright-core');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PUB = path.join(ROOT, 'public');
const OUT = path.join(ROOT, 'docs', 'showcase');
const ORIGIN = 'https://f50.example';
const now = Date.now();
fs.mkdirSync(OUT, { recursive: true });

const read = f => fs.readFileSync(path.join(PUB, f), 'utf8');
// 展示用静态文件：替换掉仓库中的默认 Wi-Fi 名称/密码与真实域名，避免截图泄露。
// 仅用通用模式替换（脚本不保存真实默认值）：Wi-Fi 默认名/密码与云端域名。
const demoAppJs = read('app.js')
  .replace(/ssid: '[^']*'/, "ssid: 'F50-Demo'")
  .replace(/pass: '[^']*'/, "pass: 'demo-pass-2026'")
const demoIndex = read('index.html')
  .replace(/(<p class="ssid" id="ssidText">)[^<]*(<\/p>)/, '$1F50-Demo$2')
  .replace(/(<div class="nfc-net">[\s\S]*?<span class="v">)[^<]*<br>[^<]*(<\/span>)/, '$1F50-<br>Demo$2');

/* ---------------- 合成数据（全部为演示用） ---------------- */
const DEMO_NOTE = '（演示数据，已脱敏）';
const SMS_ITEMS = [
  { id: 11, from: '10086', body: '【演示】您本月通用流量剩余 128.50GB，本月底清零。', time: now - 120000, read: false, direction: 'received', status: 'received' },
  { id: 10, from: '13800000001', body: '周末有空一起喝咖啡吗？', time: now - 5400000, read: true, direction: 'received', status: 'received' },
  { id: 9, from: '13800000001', body: '好呀，周六下午三点见。', time: now - 5520000, read: true, direction: 'sent', status: 'sent' },
  { id: 8, from: '13800000001', body: '好久不见，最近怎么样？', time: now - 5640000, read: true, direction: 'received', status: 'received' },
  { id: 7, from: '10086', body: '【演示】您本月话费余额 56.80 元。', time: now - 7200000, read: true, direction: 'received', status: 'received' },
  { id: 6, from: '10010', body: '【演示】上月账单已生成，本期消费 59.00 元。', time: now - 90000000, read: true, direction: 'received', status: 'received' },
  { id: 5, from: '+447700900123', body: 'Hello! This is a synthetic demo message.', time: now - 180000000, read: false, direction: 'received', status: 'received' },
];
const CLIENTS = [
  { name: '演示笔记本', ip: '192.168.0.101', mac: '02:00:5E:10:20:30' },
  { name: '演示手机', ip: '192.168.0.102', mac: '02:00:5E:10:20:31' },
  { name: '演示平板', ip: '192.168.0.103', mac: '02:00:5E:10:20:32' },
];
const FLOW = {
  ok: true, accepted: true, cbnReady: false, source: 'carrierManual', carrier: 'cmcc', carrierName: '中国移动',
  remainingGB: 128.5, liveRemainingGB: 127.82, sinceUsedMB: 696.32, balanceYuan: 56.8,
  at: now - 3 * 3600 * 1000, meterSlot: '11', meterBase: 0,
  meter: { ok: true, slot: '11', tagMatch: true },
};
const ESIM = {
  profiles: [
    { iccid: '8985000000000000001', profileName: 'Demo Travel eSIM', profileNickname: '演示旅行 eSIM', serviceProviderName: 'Demo Mobile', profileState: 'enabled' },
    { iccid: '8985000000000000002', profileName: 'Demo Backup eSIM', profileNickname: '', serviceProviderName: 'Demo Cloud', profileState: 'disabled' },
    { iccid: '8985000000000000003', profileName: 'Demo Local eSIM', profileNickname: '演示本地 eSIM', serviceProviderName: 'Demo Carrier', profileState: 'disabled' },
  ],
  modem: { sim_slot: '12', ppp_status: 'ppp_connected', network_type: 'LTE', network_provider_fullname: '中国移动' },
};
const REEF = {
  running: true, mode: 'rule', active: 0, selected: 1,
  subs: ['演示订阅 A · 主力', '演示订阅 B · 备用'],
  nodes: ['演示节点 01 · 香港', '演示节点 02 · 新加坡', '演示节点 03 · 日本', '演示节点 04 · 美国', '演示节点 05 · 自动选择'],
  latency: [86, 63, 132, 240, -1], format: 'Clash YAML', rules: 1284, ignored: 2, skipped: 3,
};
const UU = {
  running: true, installed: true, version: 'v14.11.2', interface: 'br0',
  binding: '当前未绑定游戏设备；请在 UU 主机加速 App 内连接演示 Wi-Fi 并绑定本机（演示界面）。',
};
const PHONE = {
  items: [
    { number: '13800000001', time: now - 600000, duration: '45', type: 2 },
    { number: '10086', time: now - 3600000, duration: '68', type: 1 },
    { number: '13900000002', time: now - 86400000, duration: '0', type: 3 },
    { number: '4008000000', time: now - 172800000, duration: '12', type: 2 },
  ],
};
const CHAT_REPLY = '当前 F50 Pro 运行正常：\n· 移动网络：5G，连接稳定\n· 接入设备：3 台\n· 存储可用：约 51.2 GB\n· 短信桥接与流量计量服务均在运行\n（演示回复，已脱敏）';
const json = (obj, code = 200) => ({ status: code, contentType: 'application/json; charset=utf-8', body: JSON.stringify(obj) });
const text = (body, contentType = 'text/plain; charset=utf-8', code = 200) => ({ status: code, contentType, body });

function apiGet(name) {
  switch (name) {
    case '/api/status': return json({
      carrier: '中国移动', netType: '5G', netState: '网络正常', up: 92.4, down: 386.1,
      flowUsed: '128.50 GB', flowPct: 42, sim: 'SIM 2', clients: CLIENTS.length, storage: '12.8GB/64GB', storagePct: 20,
      version: 'F50ProV1.0.0B28', sms: '2 条未读短信', esim: 'eSIM 卡已识别', clash: 'Mihomo 运行中',
      battery: 86, uptime: '12 天', ssid: 'F50-Demo',
    });
    case '/api/flow': return json(FLOW);
    case '/api/clients': return json({ clients: CLIENTS });
    case '/api/sim': return json({ currentSlot: '12', operator: '中国移动', job: { status: 'idle' }, slots: [
      { id: '11', slot: 1, name: 'SIM 1', selected: false }, { id: '12', slot: 2, name: 'SIM 2', selected: true },
    ] });
    case '/api/roaming': return json({ on: false });
    case '/api/data': return json({ on: true });
    case '/api/netmode': return json({ mode: 'WL_AND_5G' });
    case '/api/sms': return json({ items: SMS_ITEMS, unread: 2 });
    case '/api/esim': return json(ESIM);
    case '/api/phone': return json(PHONE);
    case '/api/uu': return json(UU);
    case '/api/push/key': return json({ key: '' });
    case '/api/speed': return json({ items: [] });
    case '/api/flow/carrier': return json({ ok: true, sim: { present: true, detected: 'cmcc', detectedName: '中国移动', plmn: '46000' }, profile: { carrier: 'auto', effectiveCarrier: 'cmcc', sms: { number: '10086', command: 'CXLL' } }, presets: [], job: { status: 'idle' }, cbnReady: false });
    default: return json({ error: 'not found' }, 404);
  }
}
function apiPost(name) {
  if (name === '/api/reef/control') return json(REEF);
  if (name === '/api/sms/read') return json({ ok: true, unread: 1 });
  if (name === '/api/openclaw/chat') return text(CHAT_REPLY + '\n', 'text/plain; charset=utf-8');
  return json({ ok: true });
}

async function newPage(browser, height = 844) {
  const context = await browser.newContext({
    viewport: { width: 390, height }, deviceScaleFactor: 2, locale: 'zh-CN', serviceWorkers: 'block', timezoneId: 'Asia/Shanghai',
  });
  await context.addInitScript(() => { try { localStorage.setItem('f50-visible-v2-esim', 'on'); localStorage.setItem('f50-visible-v2-game', 'on'); } catch {} });
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url()), name = url.pathname;
    if (url.origin !== ORIGIN) return route.abort();
    if (req.method() === 'GET') {
      if (name === '/' || name === '/index.html') return route.fulfill(text(demoIndex, 'text/html; charset=utf-8'));
      if (name === '/app.js') return route.fulfill(text(demoAppJs, 'text/javascript; charset=utf-8'));
      if (name === '/openclaw-chat.html') return route.fulfill(text(read('openclaw-chat.html'), 'text/html; charset=utf-8'));
      if (name === '/version.json') return route.fulfill(text(read('version.json'), 'application/json; charset=utf-8'));
      if (name === '/api/openclaw/status') return route.fulfill(json({ unlocked: true }));
      if (name.startsWith('/api/')) return route.fulfill(apiGet(name));
      const file = path.join(PUB, name.slice(1));
      if (file.startsWith(PUB) && fs.existsSync(file) && fs.statSync(file).isFile()) return route.fulfill({ path: file });
      return route.fulfill(text('not found', 'text/plain', 404));
    }
    if (req.method() === 'POST') return route.fulfill(apiPost(name));
    return route.fulfill(text('method', 'text/plain', 405));
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  return { context, page, errors };
}

async function fitMain(page) {
  await page.setViewportSize({ width: 390, height: 600 });
  await page.waitForTimeout(140);
  const h = await page.evaluate(() => {
    const panel = document.querySelector('.panel.active'), scroller = document.querySelector('#scroll');
    return Math.ceil(panel.getBoundingClientRect().bottom + scroller.scrollTop + 22);
  });
  await page.setViewportSize({ width: 390, height: Math.min(1400, Math.max(620, h)) });
}
async function fitSheet(page) {
  await page.waitForTimeout(120);
  const h = await page.evaluate(() => {
    const nav = document.querySelector('.sheet-nav').getBoundingClientRect().height;
    const body = document.querySelector('#sheetBody'), child = body.lastElementChild;
    body.scrollTop = 0;
    const content = child ? child.getBoundingClientRect().bottom - body.getBoundingClientRect().top + body.scrollTop : body.scrollHeight;
    return Math.ceil(nav + content + 30);
  });
  await page.setViewportSize({ width: 390, height: Math.min(2000, Math.max(460, h)) });
}
async function shot(page, file) {
  await page.waitForTimeout(360);
  await page.screenshot({ path: path.join(OUT, file) });
  console.log('saved', file);
}

async function makeDiagram(browser) {
  const context = await browser.newContext({ viewport: { width: 1180, height: 620 }, deviceScaleFactor: 2, locale: 'zh-CN' });
  const page = await context.newPage();
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box}html,body{margin:0;height:100%;font-family:-apple-system,"Noto Sans SC","Microsoft YaHei",sans-serif}
    body{background:linear-gradient(160deg,#eef4ff,#f8fbff 55%,#eef7ff);padding:36px 40px;color:#172033}
    .kicker{font-size:14px;color:#5b6b86;letter-spacing:.08em;font-weight:600}.title{font-size:29px;font-weight:750;margin-top:8px}
    .sub{font-size:15px;color:#5d6b80;margin-top:8px}.flow{display:flex;align-items:stretch;gap:14px;margin-top:30px}
    .node{background:#fff;border-radius:20px;padding:19px 18px;box-shadow:0 10px 30px rgba(35,75,140,.10);flex:1;min-width:0;border:1px solid #e4ecf8}
    .node .ico{font-size:24px;line-height:1}.node b{display:block;font-size:17px;margin-top:10px}.node small{display:block;font-size:12.5px;color:#627188;line-height:1.65;margin-top:6px}
    .arrow{display:flex;align-items:center;color:#4380f5;font-size:23px;font-weight:700;flex:none}
    .public .tag{display:inline-block;font-size:11.5px;color:#2564df;background:#e8f1ff;padding:3px 8px;border-radius:99px;margin-bottom:8px;font-weight:650}
    .direct{margin-top:22px;background:rgba(255,255,255,.72);border:1px dashed #b8ccef;border-radius:16px;padding:14px 18px;display:flex;gap:14px;align-items:center;font-size:14px}
    .direct b{white-space:nowrap;color:#2259d6}.direct span{color:#5b6b86}.pill{font-size:12px;padding:4px 10px;border-radius:99px;background:#fff;border:1px solid #dfe9f7;color:#41526a;margin-right:6px}
    .foot{font-size:12px;color:#7b8aa0;margin-top:19px}.domain{font-family:ui-monospace,Menlo,monospace;background:#f0f5ff;color:#2459c9;border-radius:7px;padding:2px 7px;font-size:13px}
  </style></head><body>
    <div class="kicker">PUBLIC ACCESS</div><div class="title">挂载公网域名，随时访问家里的 F50 Pro</div>
    <div class="sub">无需公网 IP：云端网关 + 反向 SSH 隧道；也可以在同网段直接走局域网。</div>
    <div class="flow">
      <div class="node public"><span class="tag">HTTPS</span><div class="ico">🌐</div><b>浏览器 / PWA</b><small>手机或电脑<br><span class="domain">https://f50.example.com</span></small></div>
      <div class="arrow">→</div>
      <div class="node"><div class="ico">☁️</div><b>Cloudflare Tunnel</b><small>可选 · 免公网 IP / 免端口映射<br>TLS 在边缘终止</small></div>
      <div class="arrow">→</div>
      <div class="node"><div class="ico">🛰️</div><b>云端网关 <small style="display:inline">server.mjs</small></b><small>登录鉴权 · API 转发<br>SSH 连接池 · Web Push</small></div>
      <div class="arrow">→</div>
      <div class="node"><div class="ico">📱</div><b>F50 Pro（需要 Root）</b><small>httpd :8090 · sms-bridge :8091<br>Reef · UU · eSIM · 流量计量</small></div>
    </div>
    <div class="direct">🏠 <b>同一 Wi-Fi 直连</b><span class="domain">http://192.168.0.1:8090</span><span>不依赖公网；公网断开时仍可用</span></div>
    <div class="foot"><span class="pill">仅密钥 SSH</span><span class="pill">独立登录 Cookie</span><span class="pill">Web Push 推送</span> · 域名、IP 与数据均为示意</div>
  </body></html>`;
  await page.setContent(html);
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT, '08-public-access.png') });
  console.log('saved 08-public-access.png');
  await context.close();
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--no-sandbox', '--disable-background-networking', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND'] });
  try {
    // 01 Wi-Fi
    {
      const { context, page, errors } = await newPage(browser, 900);
      await page.goto(ORIGIN + '/#wifi');
      await page.waitForFunction(() => document.querySelector('#ssidText') && document.querySelector('#ssidText').textContent === 'F50-Demo');
      await page.waitForFunction(() => document.querySelector('#carrierName').textContent === '中国移动');
      await page.waitForSelector('#qrGrid i');
      await fitMain(page);
      await shot(page, '01-wifi.png');
      if (errors.length) throw new Error('wifi errors: ' + errors.join('; '));
      await context.close();
    }
    // 02 Network overview (feature cards)
    {
      const { context, page, errors } = await newPage(browser, 1000);
      await page.goto(ORIGIN + '/#net');
      await page.waitForFunction(() => /127\.82\s*GB/.test(document.querySelector('#flowText').textContent));
      await page.waitForFunction(() => /SIM2/.test(document.querySelector('#simMini').textContent));
      await page.waitForSelector('#reefCard');
      await fitMain(page);
      await shot(page, '02-network.png');
      if (errors.length) throw new Error('network errors: ' + errors.join('; '));
      await context.close();
    }
    // 03 eSIM
    {
      const { context, page, errors } = await newPage(browser, 1480);
      await page.goto(ORIGIN + '/#net');
      await page.waitForSelector('#esimCard');
      await page.click('#esimCard');
      await page.waitForSelector('.esim-card');
      await page.waitForFunction(() => document.querySelectorAll('.esim-card').length === 3);
      await fitSheet(page);
      await shot(page, '03-esim.png');
      if (errors.length) throw new Error('esim errors: ' + errors.join('; '));
      await context.close();
    }
    // 04 Reef proxy
    {
      const { context, page, errors } = await newPage(browser, 1120);
      await page.goto(ORIGIN + '/#net');
      await page.waitForSelector('#reefCard');
      await page.click('#reefCard');
      await page.waitForFunction(() => document.querySelector('#reefStatus') && document.querySelector('#reefStatus').textContent === '代理运行中');
      await page.waitForFunction(() => document.querySelectorAll('#latencyList .probeRow').length === 5);
      await fitSheet(page);
      await shot(page, '04-reef.png');
      if (errors.length) throw new Error('reef errors: ' + errors.join('; '));
      await context.close();
    }
    // 05 UU
    {
      const { context, page, errors } = await newPage(browser, 900);
      await page.goto(ORIGIN + '/#net');
      await page.waitForSelector('#gameCard');
      await page.click('#gameCard');
      await page.waitForFunction(() => /UU 插件运行中/.test(document.querySelector('#uuState').innerText));
      await fitSheet(page);
      await shot(page, '05-uu.png');
      if (errors.length) throw new Error('uu errors: ' + errors.join('; '));
      await context.close();
    }
    // 06 SMS list + thread
    {
      const { context, page, errors } = await newPage(browser, 900);
      await page.goto(ORIGIN + '/#sms');
      await page.waitForFunction(() => document.querySelectorAll('.sms-thread').length === 4);
      await fitSheet(page);
      await shot(page, '06-sms.png');
      await page.locator('.sms-thread', { hasText: '13800000001' }).click();
      await page.waitForSelector('.sms-messages .sms-message');
      await page.waitForFunction(() => document.querySelectorAll('.sms-messages .sms-message').length === 3);
      await fitSheet(page);
      await shot(page, '06b-sms-thread.png');
      if (errors.length) throw new Error('sms errors: ' + errors.join('; '));
      await context.close();
    }
    // 07 Phone
    {
      const { context, page, errors } = await newPage(browser, 900);
      await page.goto(ORIGIN + '/#phone');
      await page.waitForFunction(() => document.querySelectorAll('#phoneLogs .list-row').length === 4);
      await fitSheet(page);
      await shot(page, '07-phone.png');
      if (errors.length) throw new Error('phone errors: ' + errors.join('; '));
      await context.close();
    }
    // 08 DeepSeek chat
    {
      const { context, page, errors } = await newPage(browser, 620);
      await page.goto(ORIGIN + '/openclaw-chat.html');
      await page.waitForSelector('#t');
      await page.fill('#t', '帮我概括一下当前设备运行状态');
      await page.click('#b');
      await page.waitForFunction(() => {
        const ai = [...document.querySelectorAll('#log .msg.ai')];
        return ai.length >= 2 && /演示回复/.test(ai[ai.length - 1].textContent) && !document.querySelector('#b').disabled;
      });
      await shot(page, '08-deepseek.png');
      if (errors.length) throw new Error('chat errors: ' + errors.join('; '));
      await context.close();
    }
    await makeDiagram(browser);
  } finally {
    await browser.close();
  }
})().catch(e => { console.error('FAIL', e.stack || e.message); process.exit(1); });
