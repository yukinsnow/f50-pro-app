/* F50 Pro 控制台 —— 前端交互层
 * 数据源: 优先 fetch /api/* (F50 上的本地服务), 失败则回退内置演示数据
 */
(function () {
  'use strict';

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  var state = {
    tab: 'wifi',
    band: '5GHz',
    ssid: 'F50-Demo',
    pass: 'demo-password',
    showPass: false,
    switches: { mobile: true, roaming: false, dual: false, led: true, online: true },
    online: false
  };

  try { state.switches.online = localStorage.getItem('f50-online-notify') !== 'off'; } catch (e) {}

  /* ---------------- 主题工具 ---------------- */
  function hashStr(s) {
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function isFinderOn(x, y, n) {
    var ox = x >= n - 7 ? n - 7 : 0, oy = y >= n - 7 ? n - 7 : 0;
    var lx = x - ox, ly = y - oy;
    if (lx < 0 || lx > 6 || ly < 0 || ly > 6) return false;
    var edge = lx === 0 || lx === 6 || ly === 0 || ly === 6;
    var core = lx >= 2 && lx <= 4 && ly >= 2 && ly <= 4;
    return edge || core;
  }
  function buildQR(seed) {
    var n = 21, el = $('#qrGrid'), rnd = mulberry32(hashStr(seed)), html = '';
    for (var y = 0; y < n; y++) {
      for (var x = 0; x < n; x++) {
        var finder = (x < 7 && y < 7) || (x >= n - 7 && y < 7) || (x < 7 && y >= n - 7);
        var on = finder ? isFinderOn(x, y, n) : rnd() > 0.54;
        html += on ? '<i class="on"></i>' : '<i></i>';
      }
    }
    el.innerHTML = html;
  }

  function toast(msg) {
    var t = $('#toast');
    if (!t) {
      t = document.createElement('div'); t.className = 'toast'; t.id = 'toast';
      document.body.appendChild(t);
    }
    t.textContent = msg; t.classList.add('show');
    clearTimeout(t._h);
    t._h = setTimeout(function () { t.classList.remove('show'); }, 1900);
  }

  /* ---------------- 渲染 ---------------- */
  function renderWifi() {
    $('#bandText').textContent = state.band;
    $('#ssidText').textContent = state.ssid;
    $('#pwText').textContent = state.showPass ? state.pass : '••••••••';
    buildQR('WIFI:T:WPA;S:' + state.ssid + ';P:' + state.pass + ';;');
  }

  function renderSwitches() {
    $$('.switch').forEach(function (el) {
      var k = el.getAttribute('data-switch');
      if (state.switches[k]) el.classList.add('on'); else el.classList.remove('on');
    });
  }

  function syncDeviceSwitches() {
    function one(ep, key) {
      return fetch(apiUrl(ep + (ep.indexOf('?') >= 0 ? '&' : '?') + '_=' + Date.now()), { credentials: 'same-origin' })
        .then(function (r) { return r.json(); })
        .then(function (d) { if (d && typeof d.on === 'boolean') { state.switches[key] = d.on; renderSwitches(); } })
        .catch(function () {});
    }
    one('/api/roaming', 'roaming');
    one('/api/data', 'mobile');
  }

  /* ---------------- 标签页 ---------------- */
  function setTab(t, silent) {
    state.tab = t;
    $$('.tab').forEach(function (x) { x.classList.toggle('active', x.getAttribute('data-tab') === t); });
    $$('.panel').forEach(function (p) { p.classList.toggle('active', p.getAttribute('data-panel') === t); });
    if (!silent && history.replaceState) history.replaceState(null, '', '#' + t);
  }
  $$('.tab').forEach(function (b) {
    b.addEventListener('click', function () {
      var t = b.getAttribute('data-tab');
      if (t === state.tab) return;
      setTab(t);
      $('#scroll').scrollTo({ top: 0, behavior: 'smooth' });
    });
  });
  window.addEventListener('hashchange', function () {
    var h = (location.hash || '').slice(1);
    if (h && ['wifi', 'net', 'dev'].indexOf(h) >= 0) setTab(h, true);
  });

  /* ---------------- 开关 ---------------- */
  $$('.switch').forEach(function (el) {
    el.addEventListener('click', function (e) {
      e.stopPropagation();
      var k = el.getAttribute('data-switch');
      state.switches[k] = !state.switches[k];
      el.classList.toggle('on', state.switches[k]);
      var label = { mobile: '移动数据', roaming: '网络漫游', dual: '双卡双待', led: '指示灯', online: '上线通知' }[k] || k;
      toast(label + (state.switches[k] ? ' 已开启' : ' 已关闭'));
      var ep = { mobile: '/api/data', roaming: '/api/roaming' }[k];
      if (ep) {
        fetch(apiUrl(ep + '?on=' + (state.switches[k] ? '1' : '0')), { credentials: 'same-origin' })
          .then(function (r) { return r.json(); })
          .then(function (d) {
            if (!d || d.error) { toast(label + ' 设置失败'); return; }
            if (typeof d.on === 'boolean') { state.switches[k] = d.on; renderSwitches(); toast(label + (d.on ? ' 已开启' : ' 已关闭')); }
          })
          .catch(function () { toast(label + ' 设置失败'); });
      }
    });
  });

  /* ---------------- Wi-Fi 交互 ---------------- */
  $('#eyeBtn').addEventListener('click', function () {
    state.showPass = !state.showPass; renderWifi();
  });
  $('#bandBtn').addEventListener('click', function () {
    state.band = state.band === '5GHz' ? '2.4GHz' : '5GHz';
    renderWifi();
    toast('已切换到 ' + state.band + '（重启 Wi-Fi 后生效）');
  });
  $('#ssidText').addEventListener('click', function () {
    var v = prompt('Wi-Fi 名称', state.ssid);
    if (v && v.trim()) { state.ssid = v.trim(); renderWifi(); }
  });
  $('#ssidText').style.cursor = 'pointer';

  /* ---------------- 顶栏 ---------------- */
  $('#settingsBtn').addEventListener('click', openSettings);

  /* ---------------- 速率轮询 ---------------- */
  var up = 0, down = 0;
  function fmt(v) {
    if (v >= 1024) return (v / 1024).toFixed(2) + '<small>MB/s</small>';
    return v.toFixed(1) + '<small>KB/s</small>';
  }
  function paintRates() {
    $('#upRate').innerHTML = fmt(up);
    $('#downRate').innerHTML = fmt(down);
  }
  setInterval(function () {
    if (state.online) return; // 真实模式下由 API 提供
    up = Math.max(0, up + (Math.random() - 0.5) * 90);
    down = Math.max(0, down + (Math.random() - 0.5) * 220);
    paintRates();
  }, 1200);

  /* ---------------- 数据层 ---------------- */
  var API_ROOT = window.API_ROOT || '/api';
  var localAccess = API_ROOT === '/cgi-bin';
  var cloudBase = String(window.F50_CLOUD_URL || 'https://f50.example.com').replace(/\/+$/, '');
  var switchUrl = localAccess ? cloudBase + '/' : 'http://192.168.0.1:8090/';
  var switchLabel = localAccess ? '切回云端' : '局域网直连';
  $('#connectionMode').textContent = localAccess ? '局域网访问 · 不依赖公网' : '云端访问';
  $('#connectionSwitch').href = switchUrl;
  $('#connectionSwitch').textContent = switchLabel;
  function apiUrl(p) {
    if (p.indexOf('/api/') !== 0) return p;
    if (API_ROOT === '/cgi-bin') {
      var q = p.indexOf('?') >= 0 ? p.slice(p.indexOf('?')) : '';
      if (p === '/api/sim' || p.indexOf('/api/sim?') === 0) return '/cgi-bin/sim/list' + q;
      if (p === '/api/esim') return '/cgi-bin/esim/list';
      if (p === '/api/cells') return '/cgi-bin/cells/list';
      if (p === '/api/speed') return '/cgi-bin/speed/list';
      if (p === '/api/uu') return '/cgi-bin/uu/list';
      if (p === '/api/clients') return '/cgi-bin/clients/list';
      if (p === '/api/phone') return '/cgi-bin/phone/list';
      if (p === '/api/sms' || p.indexOf('/api/sms?') === 0) return '/cgi-bin/sms/list' + q;
      if (p === '/api/flow' || p.indexOf('/api/flow?') === 0) return '/cgi-bin/flow/list' + q;
      return '/cgi-bin' + p.slice(4);
    }
    return API_ROOT + p.slice(4);
  }

  function call(path, body) {
    return fetch(apiUrl(path), {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin'
    }).then(function (r) {
      if (r.status === 401) { showLogin(); throw new Error('unauthorized'); }
      return r.json().then(function (data) { if (!r.ok) throw new Error(data.error || 'HTTP ' + r.status); return data; });
    });
  }

  function hydrate(d) {
    state.online = true;
    if (d.ssid) state.ssid = d.ssid;
    if (d.carrier) $('#carrierName').textContent = d.carrier;
    if (d.netType) { var nb = document.querySelector('.net-badge b'); if (nb) nb.textContent = d.netType; }
    if (typeof d.battery === 'number') state.battery = d.battery;
    if (d.uptime) state.uptime = d.uptime;
    if (d.netState) $('#netState').textContent = d.netState;
    if (typeof d.up === 'number') { up = d.up; down = d.down || 0; paintRates(); }
    if (!$('#flowText').dataset.snapshot && d.flowUsed) $('#flowText').textContent = '已用:' + d.flowUsed;
    if (!$('#flowText').dataset.snapshot && typeof d.flowPct === 'number') $('#flowBar').style.width = d.flowPct + '%';
    if (d.sim) { var sel = $('#simText'); if (sel) sel.textContent = d.sim; }
    // Client count is refreshed from the same authoritative list as the detail sheet.
    if (d.storage) $('#storageText').textContent = d.storage;
    if (typeof d.storagePct === 'number') $('#storageBar').style.width = d.storagePct + '%';
    if (d.version) $('#versionText').textContent = d.version;
    // The status snapshot has a placeholder, not a live SMS count.
    // eSIM card is populated only by a live profile read, not legacy marker files.
    renderWifi();
  }

  /* ---------------- Sheet ---------------- */
  var sheetCloseTimer;
  var sheet = $('#sheet'), sheetBody = $('#sheetBody'), sheetTitle = $('#sheetTitle');
  function openSheet(title, html) {
    clearTimeout(sheetCloseTimer);
    sheetBody.scrollTop = 0;
    sheetTitle.textContent = title;
    sheetBody.innerHTML = html;
    sheet.classList.remove('hidden');
    sheet.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(function () { sheet.classList.add('show'); });
    $('#scrim').classList.add('show');
  }
  window.openReefSheet = html => openSheet('Reef 代理', html);
  function openTerm() { location.href = '/term.html'; }
  function openChat() { location.href = localAccess ? cloudBase + '/openclaw-chat.html' : '/openclaw-chat.html'; }
  function closeSheet() {
    sheet.classList.remove('show');
    $('#scrim').classList.remove('show');
    sheet.setAttribute('aria-hidden', 'true');
    sheetCloseTimer = setTimeout(function () { sheet.classList.add('hidden'); }, 280);
  }
  $('#sheetBack').addEventListener('click', closeSheet);
  $('#scrim').addEventListener('click', closeSheet);

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeSheet();
  });

  /* ---------- eSIM ---------- */
  // 切换 / 添加 / 删除走高级后台已有的 manager.sh 引擎；写操作都是异步任务，只轮询任务结果，绝不自动重复提交。
  var esimReadPending = null;
  var esimRequest = 0;
  var esimState = { profiles: [], modem: {}, job: null, timer: null, fails: 0 };
  var ESIM_JOB_KEY = 'f50-esim-job';
  var ESIM_WATCH_ACTIVE = { waiting_job: 1, checking: 1, rolling_back: 1 };
  function esimName(p) { return p.profileNickname || p.profileName || p.serviceProviderName || '未命名配置'; }
  function esimTail(iccid) { return String(iccid || '').slice(-4); }
  function esimSaveJob(job) {
    esimState.job = job;
    try { if (job) localStorage.setItem(ESIM_JOB_KEY, JSON.stringify(job)); else localStorage.removeItem(ESIM_JOB_KEY); } catch (e) {}
  }
  function esimLoadJob() {
    try { var j = JSON.parse(localStorage.getItem(ESIM_JOB_KEY) || 'null'); if (j && /^[a-f0-9]{32}$/.test(j.id) && Date.now() - j.at < 30 * 60000) return j; } catch (e) {}
    return null;
  }
  function esimJobBox(text, tone) {
    var box = $('#esimJob');
    if (!box) return;
    box.className = 'esim-job' + (tone ? ' ' + tone : '');
    box.style.display = text ? '' : 'none';
    box.textContent = text || '';
  }
  function esimBusy() { return !!esimState.job; }

  function openEsim() {
    var request = ++esimRequest;
    openSheet('eSIM 管理', '<div id="esimView"><p class="hero-s">正在实时读取 SIM2 卡内配置…</p></div>');
    if (!esimReadPending) esimReadPending = apiGet('/api/esim').finally(function () { esimReadPending = null; });
    esimReadPending.then(function (d) {
      if (request !== esimRequest || !$('#esimView')) return;
      if (d.error) throw Error(d.error);
      if (!Array.isArray(d.profiles)) throw Error('读卡响应格式异常');
      esimState.profiles = d.profiles;
      esimState.modem = d.modem || {};
      renderEsim();
      var resume = esimState.job || esimLoadJob();
      if (resume && !esimState.timer) { esimState.job = resume; esimPoll(); }
    }).catch(function (e) {
      if (request !== esimRequest || !$('#esimView')) return;
      var view = $('#esimView');
      $('#esimText').textContent = '读取失败 · 点击重试';
      view.innerHTML = '<div class="hero-t">暂时无法读取 eSIM</div><p class="hero-s" id="slotHint">请确认已切换到 SIM 卡 2，再重试读取。</p><div id="esimJob" class="esim-job" style="display:none"></div><div class="btn-row"><button class="btn ghost" id="esimRefresh">重试读取</button><button class="btn" id="esimSim">数据卡管理</button></div>';
      $('#esimSim').onclick = openSim;
      apiGet('/api/sim').then(function (d) {
        if (!view.isConnected || request !== esimRequest) return;
        var slot = String(d.currentSlot || '');
        if (slot === '11') {
          $('#slotHint').textContent = '当前为 SIM 卡槽 1，请切换到 SIM 卡 2 使用。';
          $('#esimText').textContent = '请切换到 SIM 卡 2 使用';
        } else if (slot === '12') {
          $('#slotHint').textContent = '当前已是 SIM 卡槽 2，请检查 eSIM 卡和读卡服务后重试。';
        }
      }).catch(function () {});
      $('#esimRefresh').onclick = openEsim;
      var resume = esimState.job || esimLoadJob();
      if (resume && !esimState.timer) { esimState.job = resume; esimPoll(); }
    });
  }

  function renderEsim() {
    var d = esimState, m = d.modem || {};
    var enabled = d.profiles.filter(function (p) { return p.profileState === 'enabled'; });
    var ppp = /^(ppp_connected|ipv4_connected|ipv6_connected|ipv4_ipv6_connected)$/.test(m.ppp_status || '');
    var onSim2 = m.sim_slot === '12';
    var html = '<div class="hero"><div class="hero-ico esim"><svg><use href="#i-sim"/></svg></div><div><div class="hero-t">' + esc(enabled.length ? esimName(enabled[0]) : '暂无已启用配置') + '</div><div class="hero-s">实时读卡 · ' + d.profiles.length + ' 个配置</div></div></div>' +
      '<div class="list">' +
      '<div class="list-row"><span class="k">数据卡槽</span><span class="v">' + esc(onSim2 ? 'SIM 2（eSIM）' : (m.sim_slot === '11' ? 'SIM 1（实体卡）' : '未读取')) + '</span></div>' +
      '<div class="list-row"><span class="k">联网状态</span><span class="v">' + esc(ppp ? '已连接' + (m.network_type ? ' · ' + m.network_type : '') : (m.ppp_status || '未读取')) + '</span></div>' +
      '<div class="list-row"><span class="k">当前网络</span><span class="v">' + esc(m.network_provider_fullname || '未读取') + '</span></div></div>' +
      '<div id="esimJob" class="esim-job" style="display:none"></div>' +
      '<div class="section-label">卡内配置</div>';
    d.profiles.forEach(function (p) {
      var on = p.profileState === 'enabled';
      html += '<div class="esim-card' + (on ? ' on' : '') + '"><div class="esim-head"><div><div class="esim-name">' + esc(esimName(p)) + '</div>' +
        '<div class="hero-s">' + esc(p.serviceProviderName || '—') + ' · <span class="mono">…' + esc(esimTail(p.iccid)) + '</span></div></div>' +
        '<span class="node-delay' + (on ? ' good' : '') + '">' + (on ? '已启用' : p.profileState === 'disabled' ? '未启用' : esc(p.profileState || '未知')) + '</span></div>' +
        '<details><summary>ICCID</summary><div class="mono esim-iccid">' + esc(p.iccid || '—') + '</div></details>' +
        (on ? '' : '<div class="btn-row"><button class="btn esim-switch" data-iccid="' + esc(p.iccid) + '">切换到此配置</button><button class="btn ghost esim-del" data-iccid="' + esc(p.iccid) + '">删除</button></div>') +
        '</div>';
    });
    if (!d.profiles.length) html += '<p class="hero-s">卡内还没有配置。</p>';
    html += '<p class="sim-tip">' + (onSim2 ? '当前数据走 SIM2：切换配置会断网约 1 分钟，云端访问会暂时中断；新配置 180 秒内未联网，设备会自动切回原配置。' : '当前数据卡不是 SIM2：切换只改变卡内启用配置，不影响当前网络。') + ' 启用中的配置不能删除。</p>' +
      '<div class="section-label">添加 eSIM</div><div class="list esim-add">' +
      '<label class="f-label">激活码（二维码内容）</label><textarea class="sub-input" id="esimCode" rows="2" placeholder="LPA:1$smdp.example.com$MATCHING-ID" autocomplete="off" autocapitalize="off" spellcheck="false"></textarea>' +
      '<details><summary>没有 LPA 码？分别填写 SM-DP+ 地址与激活码</summary><label class="f-label">SM-DP+ 地址</label><input class="sub-input" id="esimSmdp" placeholder="smdp.example.com" autocapitalize="off" spellcheck="false"><label class="f-label">激活码 / Matching ID</label><input class="sub-input" id="esimMatch" autocapitalize="off" spellcheck="false"></details>' +
      '<label class="f-label">确认码（运营商要求时填写，可留空）</label><input class="sub-input" id="esimConfirm" autocomplete="off">' +
      (typeof window.BarcodeDetector === 'function' ? '<label class="btn ghost esim-qr">从二维码图片识别<input type="file" accept="image/*" id="esimQr" hidden></label>' : '') +
      '<button class="btn" id="esimDownload">下载并添加</button>' +
      '<p class="hero-s">激活码在浏览器内用设备公钥加密后再提交；下载需要设备当前能上网，通常 1–3 分钟。新配置下载后默认未启用。</p></div>' +
      '<button class="btn ghost" id="esimRefresh">刷新卡状态</button>';
    $('#esimView').innerHTML = html;
    $('#esimText').textContent = enabled.length ? esimName(enabled[0]) + ' · 卡内已启用' : '暂无已启用配置';
    $('#esimRefresh').onclick = openEsim;
    $$('#esimView .esim-switch').forEach(function (b) { b.onclick = function () { esimSwitch(b.dataset.iccid); }; });
    $$('#esimView .esim-del').forEach(function (b) { b.onclick = function () { esimDelete(b.dataset.iccid); }; });
    $('#esimDownload').onclick = esimDownload;
    var qr = $('#esimQr');
    if (qr) qr.onchange = function () {
      var f = qr.files && qr.files[0];
      if (!f) return;
      createImageBitmap(f).then(function (img) { return new window.BarcodeDetector({ formats: ['qr_code'] }).detect(img); }).then(function (codes) {
        var v = codes && codes[0] && codes[0].rawValue;
        if (!v) throw Error('未识别到二维码');
        $('#esimCode').value = v.trim();
        toast('已识别激活码');
      }).catch(function (e) { toast(e.message || '识别失败，请手动粘贴'); });
    };
    esimSyncButtons();
    if (esimState.job) esimJobBox(esimState.job.text || '有任务处理中…');
  }
  function esimSyncButtons() {
    $$('#esimView .esim-switch, #esimView .esim-del, #esimDownload').forEach(function (b) { b.disabled = esimBusy(); });
  }
  function esimProfile(iccid) { return esimState.profiles.filter(function (p) { return p.iccid === iccid; })[0]; }

  function esimSubmit(body, kind, label, extra) {
    if (esimBusy()) { toast('已有 eSIM 任务处理中，请等待完成'); return Promise.resolve(); }
    esimSaveJob({ id: '', kind: kind, label: label, at: Date.now(), text: '正在提交' + label + '…' });
    esimSyncButtons();
    esimJobBox('正在提交' + label + '…');
    return call('/api/esim/action', body).then(function (r) {
      if (r.error || !/^[a-f0-9]{32}$/.test(r.jobId || '')) throw Error(r.error || '设备未返回任务编号');
      var job = { id: r.jobId, kind: kind, label: label, at: Date.now(), watchdog: !!r.watchdog, text: label + '已提交，设备执行中…' };
      if (extra) for (var k in extra) job[k] = extra[k];
      esimSaveJob(job);
      esimState.fails = 0;
      esimJobBox(job.text);
      esimPoll();
    }).catch(function (e) {
      esimSaveJob(null);
      esimSyncButtons();
      esimJobBox(label + '未提交：' + (e.message || '请求失败'), 'bad');
    });
  }

  function esimSwitch(iccid) {
    var p = esimProfile(iccid);
    if (!p) return;
    var onSim2 = esimState.modem.sim_slot === '12';
    if (!confirm('切换到「' + esimName(p) + '」（…' + esimTail(iccid) + '）？\n' + (onSim2 ? '当前数据走 SIM2，会断网约 1 分钟，云端页面会暂时连不上。\n180 秒内新配置未联网，设备自动切回原配置。' : '当前数据卡不是 SIM2，只切换卡内启用配置。'))) return;
    esimSubmit({ op: 'switch', iccid: iccid }, 'switch', '切换', { target: iccid });
  }
  function esimDelete(iccid) {
    var p = esimProfile(iccid);
    if (!p) return;
    if (p.profileState === 'enabled') { toast('启用中的配置不能删除，请先切换到其他配置'); return; }
    var tail = esimTail(iccid);
    var v = prompt('删除「' + esimName(p) + '」后无法恢复，通常需要运营商重新发码。\n请输入 ICCID 末 4 位「' + tail + '」确认删除：');
    if (v === null) return;
    if (v.trim() !== tail) { toast('末 4 位不匹配，已取消'); return; }
    esimSubmit({ op: 'delete', iccid: iccid }, 'delete', '删除', { target: iccid });
  }

  // RSA PKCS#1 v1.5 分块加密，格式与高级后台 manager.sh 的 enc1. 输入一致。
  function esimEncrypt(key, input) {
    if (typeof BigInt !== 'function' || !window.crypto || !crypto.getRandomValues) throw Error('浏览器缺少安全加密能力，拒绝明文发送激活码');
    if (!key || !/^[0-9a-f]{256,1024}$/i.test(key.n || '') || !key.e) throw Error('设备加密公钥未就绪');
    var n = BigInt('0x' + key.n), e = BigInt(key.e), size = Math.ceil(key.n.length / 2);
    var raw = new TextEncoder().encode(JSON.stringify(input)), chunks = [];
    function pow(a, b, mod) { var x = BigInt(1), zero = BigInt(0), one = BigInt(1); a %= mod; while (b > zero) { if (b & one) x = x * a % mod; a = a * a % mod; b >>= one; } return x; }
    for (var off = 0; off < raw.length; off += size - 11) {
      var msg = raw.slice(off, off + size - 11), pad = new Uint8Array(size - msg.length - 3);
      crypto.getRandomValues(pad);
      for (var i = 0; i < pad.length; i++) while (pad[i] === 0) { var t = new Uint8Array(1); crypto.getRandomValues(t); pad[i] = t[0]; }
      var block = new Uint8Array(size); block[1] = 2; block.set(pad, 2); block.set(msg, size - msg.length);
      var hex = ''; for (var j = 0; j < block.length; j++) hex += ('0' + block[j].toString(16)).slice(-2);
      var c = pow(BigInt('0x' + hex), e, n).toString(16);
      while (c.length < size * 2) c = '0' + c;
      var bin = ''; for (var k = 0; k < c.length; k += 2) bin += String.fromCharCode(parseInt(c.substr(k, 2), 16));
      chunks.push(btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
    }
    return 'enc1.' + chunks.join('.');
  }
  function esimDownload() {
    var code = ($('#esimCode').value || '').trim();
    var smdp = ($('#esimSmdp').value || '').trim(), match = ($('#esimMatch').value || '').trim();
    if (!code && smdp) code = 'LPA:1$' + smdp + '$' + match;
    if (/^1\$/.test(code)) code = 'LPA:' + code;
    var confirmation = ($('#esimConfirm').value || '').trim();
    if (!/^LPA:1\$[^\s$]+\.[^\s$]+\$[^\s$]+(\$[^\s$]*)*$/.test(code) || code.length > 4096) { toast('请输入完整激活码：LPA:1$服务器$激活码'); return; }
    if (confirmation.length > 128 || /[\u0000-\u001f\u007f]/.test(confirmation)) { toast('确认码无效'); return; }
    if (esimBusy()) { toast('已有 eSIM 任务处理中'); return; }
    if (!confirm('下载并添加该 eSIM 配置？\n需要设备当前能上网；下载期间请勿断电。')) return;
    var btn = $('#esimDownload');
    btn.disabled = true; btn.textContent = '加密中…';
    call('/api/esim/key').then(function (k) {
      if (k.error) throw Error(k.error);
      if (k.cardReady === false) throw Error('卡片未就绪，请确认 eSIM 卡在 SIM2');
      var payload = esimEncrypt(k.publicKey, { activationCode: code, confirmationCode: confirmation });
      code = confirmation = '';
      $('#esimCode').value = ''; $('#esimConfirm').value = ''; $('#esimMatch').value = '';
      btn.textContent = '下载并添加';
      return esimSubmit({ op: 'download', payload: payload }, 'download', '下载', { before: esimState.profiles.map(function (p) { return p.iccid; }) });
    }).catch(function (e) {
      btn.disabled = esimBusy(); btn.textContent = '下载并添加';
      toast(e.message || '加密失败');
    });
  }

  function esimFinish(text, tone) {
    clearTimeout(esimState.timer); esimState.timer = null;
    esimSaveJob(null);
    toast(text);
    // 终态后重新实时读卡，界面以读卡结果为准。
    if ($('#esimView')) {
      apiGet('/api/esim').then(function (d) {
        if (!$('#esimView') || d.error || !Array.isArray(d.profiles)) throw Error();
        esimState.profiles = d.profiles; esimState.modem = d.modem || {};
        renderEsim(); esimJobBox(text, tone);
      }).catch(function () { esimSyncButtons(); esimJobBox(text + '（列表刷新失败，请手动刷新）', tone); });
    }
  }
  function esimPoll() {
    clearTimeout(esimState.timer);
    var job = esimState.job;
    if (!job) return;
    if (!job.id) { esimSaveJob(null); esimSyncButtons(); esimJobBox('上次提交未收到任务编号，请刷新列表核对结果，勿直接重复提交', 'warn'); return; }
    esimSyncButtons();
    esimState.timer = setTimeout(function () {
      call('/api/esim/job?id=' + job.id).then(function (r) {
        esimState.fails = 0;
        if (r.error) throw Error(r.error);
        var data = r.data || {};
        if (r.ok && data.pending) { job.text = job.label + '执行中，设备正在写卡…'; esimSaveJob(job); esimJobBox(job.text); return esimPoll(); }
        if (!r.ok) {
          if (data.outcomeUnknown || data.doNotRetry) return esimFinish(job.label + '结果未知：请刷新列表核对，切勿重复提交。', 'warn');
          return esimFinish(job.label + '失败：' + (r.failure || '设备拒绝'), 'bad');
        }
        if (job.kind === 'switch') {
          var w = r.watch;
          if (w && ESIM_WATCH_ACTIVE[w.state]) { job.text = w.message; esimSaveJob(job); esimJobBox(w.message); return esimPoll(); }
          if (w && w.state === 'verified_online') return esimFinish('✅ 已切换，' + w.message, 'good');
          if (w && w.state === 'rolled_back') return esimFinish('⚠️ ' + w.message, 'warn');
          if (w && (w.state === 'rollback_failed' || w.state === 'unknown' || w.state === 'not_applied')) return esimFinish('⚠️ ' + w.message, 'bad');
          if (job.watchdog && !w) { job.text = '卡内已切换，等待联网校验…'; esimSaveJob(job); esimJobBox(job.text); return esimPoll(); }
          return esimFinish(data.verified ? '✅ 卡内已切换（当前数据卡不是 SIM2，未做联网校验）' : '卡已返回成功，请核对最新状态', data.verified ? 'good' : 'warn');
        }
        if (job.kind === 'delete') return esimFinish(data.verified ? '✅ 已删除该配置' : '卡已返回成功，请刷新核对是否已删除', data.verified ? 'good' : 'warn');
        var added = Array.isArray(data.readback) ? data.readback.filter(function (p) { return (job.before || []).indexOf(p.iccid) < 0; }) : [];
        return esimFinish(added.length ? '✅ 已添加「' + esimName(added[0]) + '」，可在列表中切换启用' : '下载已完成，请刷新核对新配置', added.length ? 'good' : 'warn');
      }).catch(function (e) {
        if (e && e.message === 'unauthorized') return;
        esimState.fails++;
        var lost = Date.now() - job.at > 8 * 60000;
        if (lost) { clearTimeout(esimState.timer); esimState.timer = null; esimSyncButtons(); esimJobBox('长时间无法连到设备。若刚切换配置，设备会在 3 分钟内自动回滚；请稍后刷新或改用局域网直连核对。', 'warn'); return; }
        esimJobBox((job.kind === 'switch' ? '切换中网络会短暂断开，' : '') + '暂时连不上设备，继续等待…（' + esimState.fails + '）');
        esimPoll();
      });
    }, job.kind === 'switch' && esimState.fails ? 5000 : 3000);
  }

  function apiGet(p) {
    return fetch(apiUrl(p), { cache: 'no-store', credentials: 'same-origin' }).then(function (r) {
      if (r.status === 401) { showLogin(); throw new Error('unauthorized'); }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }
  function apiPost(p) {
    return fetch(apiUrl(p), { method: 'POST', cache: 'no-store', credentials: 'same-origin' }).then(function (r) {
      if (r.status === 401) { showLogin(); throw new Error('unauthorized'); }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  var LOGIN_URL = (window.API_ROOT === '/cgi-bin') ? '/cgi-bin/login' : '/login';
  function showLogin() {
    if (document.getElementById('loginWrap')) return;
    var d = document.createElement('div');
    d.id = 'loginWrap';
    d.className = 'login-wrap';
    d.innerHTML = '<form class="login-box" id="loginForm">' +
      '<div class="login-logo"><svg viewBox="0 0 48 48" width="30" height="30" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="20" width="30" height="16" rx="4"/><path d="M17 28h.01"/><path d="M15 20V12M33 20V12"/></svg></div>' +
      '<div class="login-title">F50 Pro 控制台</div>' +
      '<div class="login-sub">请输入访问密码 · <a href="' + switchUrl + '">' + switchLabel + '</a></div>' +
      '<input id="loginPass" type="password" placeholder="密码" required autocomplete="current-password">' +
      '<button type="submit">进入</button>' +
      '<div class="login-err" id="loginErr"></div></form>';
    document.body.appendChild(d);
    document.getElementById('loginForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var p = document.getElementById('loginPass').value;
      fetch(LOGIN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: p }),
        credentials: 'same-origin'
      }).then(function (r) { return r.json(); }).then(function (j) {
        if (j.ok) { window.location.reload(); }
        else { document.getElementById('loginErr').textContent = '密码不正确'; }
      }).catch(function () { document.getElementById('loginErr').textContent = '网络错误'; });
    });
  }
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* ---------- 短信 ---------- */
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function fmtTime(ts) {
    var d = new Date(ts), now = new Date();
    var hm = pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    if (d.toDateString() === now.toDateString()) return hm;
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hm;
  }

  function openSms() {
    openSheet('短信', '<div id="smsPage"><div class="hero"><div class="hero-ico esim"><svg><use href="#i-sms"/></svg></div>' +
      '<div><div class="hero-t">读取中…</div><div class="hero-s">正在读取设备短信</div></div></div></div>');
    loadSms();
  }

  function smsKey(number) {
    var n = String(number || '').replace(/[\s()-]/g, '');
    return /^(?:\+86|0086)1[0-9]{10}$/.test(n) ? n.replace(/^(?:\+86|0086)/, '') : n;
  }
  var smsRequest = 0, smsReadPending = Promise.resolve();
  function unreadInbox(m) { return m.direction === 'received' && m.read === false; }
  function showSmsCount(n) {
    state.unread = n;
    $('#smsText').textContent = n > 0 ? n + ' 条未读短信' : '无未读短信';
  }
  function fetchSms() {
    var request = ++smsRequest;
    // Back/refresh can be tapped while the device is still committing the read.
    return smsReadPending.then(function () { return apiGet('/api/sms'); }).then(function (d) {
      if (!Array.isArray(d.items) || !Number.isInteger(d.unread)) throw new Error(d.error || '短信数据无效');
      if (request === smsRequest) showSmsCount(d.unread);
      return d;
    });
  }
  // Snapshot just the unread inbox rows shown at click time. Never fold new arrivals into later batches.
  function queueSmsRead(messages) {
    ++smsRequest;
    var write = smsReadPending.then(async function () {
      for (var i = 0; i < messages.length; i += 100) {
        var batch = messages.slice(i, i + 100);
        var d = await call('/api/sms/read', { ids: batch.map(function (m) { return m.id; }) });
        if (!d.ok || !Number.isInteger(d.unread)) throw new Error(d.error || '设备未确认');
        batch.forEach(function (m) { m.read = true; });
        showSmsCount(d.unread);
      }
    });
    // Future reads must wait for the write, but a failed write must not block refresh or retry.
    smsReadPending = write.catch(function () {});
    return write;
  }
  function markThreadRead(t) {
    var messages = t.items.filter(unreadInbox);
    if (!messages.length || t.reading) return;
    t.reading = true;
    queueSmsRead(messages).catch(function (e) {
      if (e.message !== 'unauthorized') toast('标记已读失败：' + e.message);
    }).finally(function () { t.reading = false; });
  }
  async function markAllSms(page, items, button) {
    var messages = items.filter(unreadInbox);
    if (button.disabled || !messages.length || page !== $('#smsPage')) return;
    button.disabled = true;
    button.textContent = '处理中…';
    $$('.sms-thread').forEach(function (row) { row.disabled = true; });
    try {
      await queueSmsRead(messages);
      toast('已将 ' + messages.length + ' 条短信标为已读');
    } catch (e) {
      if (e.message !== 'unauthorized') toast('标记已读失败：' + e.message);
    }
    // Reconcile partial successes and newly arrived messages. Never reopen a dismissed list.
    if (page !== $('#smsPage')) return;
    try {
      items = (await fetchSms()).items;
    } catch (e) {
      if (page === $('#smsPage') && e.message !== 'unauthorized') toast('列表刷新失败，请稍后刷新');
    }
    if (page === $('#smsPage')) renderSmsList(page, items);
  }
  function loadSms() {
    $('#sheetTitle').textContent = '短信';
    $('#sheetBody').innerHTML = '<div class="sms-toolbar sms-list-tools"><button class="btn" id="smsCompose">发送短信</button>' +
      '<button class="btn ghost" id="smsMarkAll" disabled>全部已读</button><button class="btn ghost" id="smsRefresh">刷新</button></div><div id="smsPage">读取中…</div>';
    $('#smsCompose').addEventListener('click', function () { openSmsCompose(); });
    $('#smsRefresh').addEventListener('click', loadSms);
    var page = $('#smsPage');
    fetchSms().then(function (d) {
      if ($('#smsPage') === page) renderSmsList(page, d.items);
    }).catch(function (e) { if ($('#smsPage') === page) page.textContent = '读取失败：' + e.message + '，请点击顶部刷新'; });
  }
  function renderSmsList(page, items) {
    var unread = items.filter(unreadInbox).length, button = $('#smsMarkAll');
    button.disabled = !unread;
    button.textContent = '全部已读';
    button.onclick = function () { markAllSms(page, items, button); };
    var grouped = Object.create(null);
    items.forEach(function (m) {
      var key = smsKey(m.from);
      if (!grouped[key]) grouped[key] = { number: m.from, items: [], unread: 0 };
      grouped[key].items.push(m);
      if (unreadInbox(m)) grouped[key].unread++;
    });
    var smsThreads = Object.keys(grouped).map(function (k) {
      var t = grouped[k]; t.items.sort(function (a, b) { return a.time - b.time; }); return t;
    }).sort(function (a, b) { return b.items[b.items.length - 1].time - a.items[a.items.length - 1].time; });
    var html = '<p class="hero-s">共 ' + smsThreads.length + ' 个会话 · ' + items.length + ' 条短信 · ' + (unread ? unread + ' 条未读' : '无未读') + '</p><div class="list">';
    smsThreads.forEach(function (t, i) {
      var m = t.items[t.items.length - 1];
      html += '<button class="list-row sms-row sms-thread' + (t.unread ? ' unread' : '') + '" data-i="' + i + '"><div class="sms-from">' + esc(t.number) + (t.unread ? ' · ' + t.unread + ' 未读' : '') + '<span class="sms-time">' + fmtTime(m.time) + '</span></div><div class="sms-body">' + (m.direction === 'sent' ? '我：' : '') + esc(m.body) + '</div><div class="hero-s">' + t.items.length + ' 条短信</div></button>';
    });
    page.innerHTML = html + (smsThreads.length ? '' : '<p>暂无短信</p>') + '</div>';
    $$('.sms-thread').forEach(function (row) { row.addEventListener('click', function () { openSmsThread(smsThreads[Number(row.dataset.i)]); }); });
  }
  function openSmsThread(t) {
    $('#sheetTitle').textContent = t.number;
    var html = '<div class="sms-toolbar"><button class="btn ghost" id="smsBack">‹ 会话列表</button><button class="btn" id="smsReply">回复</button></div><div class="sms-messages">';
    t.items.forEach(function (m, i) {
      html += '<div class="card sms-message ' + (m.direction === 'sent' ? 'outgoing' : '') + '"><div class="hero-s">' + (m.direction === 'sent' ? '我发送的' : '收到的') + ' · ' + fmtTime(m.time) + (m.status === 'failed' ? ' · 发送失败' : '') + '</div><div class="sms-detail">' + esc(m.body) + '</div><div class="sms-actions"><button class="sms-reply" data-i="' + i + '">回复</button><button class="sms-forward" data-i="' + i + '">转发</button></div></div>';
    });
    $('#sheetBody').innerHTML = html + '</div>';
    sheetBody.scrollTop = sheetBody.scrollHeight;
    markThreadRead(t);
    $('#smsBack').addEventListener('click', loadSms);
    var reply = function () { openSmsCompose(t.number, '', function () { openSmsThread(t); }); };
    $('#smsReply').addEventListener('click', reply);
    $$('.sms-reply').forEach(function (el) { el.addEventListener('click', reply); });
    $$('.sms-forward').forEach(function (el) { el.addEventListener('click', function () { openSmsCompose('', t.items[Number(el.dataset.i)].body, function () { openSmsThread(t); }); }); });
  }

  function openSmsCompose(number, content, back) {
    $('#sheetTitle').textContent = '发送短信';
    $('#sheetBody').innerHTML = '<div class="card" style="min-height:0">' +
      '<label class="f-label" for="smsTo">收件号码</label><input class="sub-input" id="smsTo" type="tel" placeholder="手机号或运营商服务号" maxlength="21">' +
      '<label class="f-label" for="smsBody">短信内容</label><textarea class="sub-input" id="smsBody" rows="5" maxlength="670" placeholder="输入短信内容"></textarea>' +
      '<p class="hero-s">通过当前 SIM 卡发送，资费按运营商套餐计算</p><button class="btn" id="smsSend">发送</button><button class="btn ghost" id="smsCancel">返回</button></div>';
    $('#smsTo').value = number || '';
    $('#smsBody').value = content || '';
    $('#smsCancel').addEventListener('click', back || loadSms);
    var requestId = 'sms-' + Date.now() + '-' + Math.random().toString(36).slice(2);
    $('#smsSend').addEventListener('click', function () {
      var button = this, number = $('#smsTo').value.trim(), content = $('#smsBody').value;
      if (!/^\+?[0-9]{3,20}$/.test(number) || !content.trim()) return toast('请输入正确号码和短信内容');
      button.disabled = true; button.textContent = '正在发送…';
      call('/api/sms/send', { number: number, content: content, requestId: requestId }).then(function (d) {
        if (!d.ok) throw new Error(d.error || '发送失败');
        toast(d.status === 'sent' ? '短信已发送' : '设备已受理，发送结果待确认'); loadSms();
      }).catch(function (e) { toast(e.message || '发送失败'); button.disabled = false; button.textContent = '发送'; });
    });
  }

  function refreshSmsBadge() {
    fetchSms().catch(function () {
      if (state.unread == null) $('#smsText').textContent = '未读数暂不可用';
    });
  }

  /* ---------- 数据流量 ---------- */
  function fmtMB(mb) {
    if (mb >= 1024) return (mb / 1024).toFixed(2) + ' GB';
    return mb.toFixed(1) + ' MB';
  }
  function isRemaining(f) { return !!f && Number.isFinite(f.remainingGB); }
  function remainingNow(f) { return Number.isFinite(f.liveRemainingGB) ? f.liveRemainingGB : f.remainingGB; }
  var FLOW_NAMES = { cbn: '中国广电', cmcc: '中国移动', cucc: '中国联通', ctcc: '中国电信', custom: '其他 / 境外运营商' };
  function flowCarrierName(f) {
    if (f && f.carrierName) return f.carrierName;
    if (f && f.carrier) return FLOW_NAMES[f.carrier] || '其他 / 境外运营商';
    if (f && String(f.source || '').indexOf('cbn') === 0) return '中国广电';
    return '';
  }
  function flowSourceText(f) {
    if (!f) return '';
    var m = { cbnApi: '查询结果', cbnManual: '手动校准', carrierSms: '短信回复', carrierApi: '联网接口', carrierManual: '手动校准', sms: '短信校准（旧版）', manual: '套餐总量 · 手动校准', default: '默认值' };
    if (f.source === 'carrierSms' || f.source === 'carrierApi' || f.source === 'carrierManual') return (flowCarrierName(f) ? flowCarrierName(f) + ' · ' : '') + (m[f.source] || f.source);
    if (f.source === 'cbnApi' || f.source === 'cbnManual') return '中国广电 · ' + (m[f.source] || f.source);
    return m[f.source] || f.source || '未知';
  }
  function showRemaining(f) {
    var el = $('#flowText'); if (!el) return;
    el.dataset.snapshot = '1';
    var bar = $('#flowBar'); if (bar && bar.parentElement) bar.parentElement.style.display = 'none';
    el.textContent = '剩余 ' + remainingNow(f).toFixed(2) + ' GB';
    if (Number.isFinite(f.balanceYuan)) el.append(document.createElement('br'), '余额 ¥' + Number(f.balanceYuan).toFixed(2));
  }
  function fmtFullTime(t) { return Number.isFinite(t) && t > 0 ? new Date(t).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '—'; }
  function flowCarrierLine(snap) {
    var sim = (snap && snap.sim) || {}, prof = (snap && snap.profile) || {};
    if (!sim.present) return sim.error || '未检测到 SIM 卡';
    var head = (sim.slotName || '当前 SIM') + ' · ';
    var det = sim.detectedName || null;
    if (prof.carrier && prof.carrier !== 'auto') {
      var s = head + '手动选择：' + (prof.effectiveName || '—');
      if (det && sim.detected !== prof.carrier) s += '，自动识别为 ' + det;
      if (sim.plmn) s += '（' + sim.plmn + '）';
      return s;
    }
    return head + '自动识别：' + (det || '未能识别，请手动选择运营商') + (sim.plmn ? '（' + sim.plmn + '）' : '');
  }
  function flowCandidateHtml(c) {
    function row(k, v) { return '<div class="list-row"><span class="k">' + esc(k) + '</span><span class="v">' + esc(v) + '</span></div>'; }
    var rows = [row('剩余流量', Number(c.remainingGB).toFixed(2) + ' GB')];
    if (Number.isFinite(c.balanceYuan)) rows.push(row('话费余额', '¥' + Number(c.balanceYuan).toFixed(2)));
    if (c.carrierName) rows.push(row('运营商', c.carrierName));
    rows.push(row('查询时间', fmtFullTime(c.receivedAt || c.queryAt || Date.now())));
    var html = '<div class="list">' + rows.join('') + '</div>';
    if (c.reply) html += '<div class="section-label">运营商回复</div><div class="list" style="padding:12px"><div class="pre">' + esc(c.reply) + '</div></div>';
    return html;
  }
  function apiAuthLabel(a) { return a === 'bearer' ? 'Bearer 令牌' : a === 'key' ? 'X-API-Key' : '无需鉴权'; }

  // Keep response parsing in this tab. No cookies, login parameters, subscriber
  // identifiers or unrecognized fields from the file are part of the POST.
  function readCbnResult(raw) {
    var q = raw;
    if (q && q.schema === 'cbn-10099-capture-evidence-v1' && Array.isArray(q.endpoints)) {
      var matches = q.endpoints.filter(function (e) {
        return e && e.method === 'POST' && e.http_status === 200 && e.url === 'https://app.10099.com.cn/contact-web/api/busi/qryUserInfo';
      });
      q = matches.length === 1 ? matches[0].response_decoded : null;
    }
    var d = q && q.data, u = d && d.userData;
    if (!u || q.ok !== true || q.status !== '000000' || d.respCode !== '000000' || !Number.isSafeInteger(q.timestamp) || q.timestamp < 1000000000000 || q.timestamp >= 10000000000000)
      throw Error('请使用查询成功的 qryUserInfo 响应，不要粘贴登录信息。');
    if (![u.flow, u.flowAll, u.flowUserd].every(function (v) { return Number.isSafeInteger(v) && v >= 0 && v < 1048576000000; }) || u.flow + u.flowUserd !== u.flowAll)
      throw Error('通用流量的剩余、已用和总量不一致。');
    if (!Number.isSafeInteger(u.fee) || u.fee <= -10000000 || u.fee >= 100000000 || typeof u.finBalance !== 'string' || !/^-?\d{1,6}(?:\.\d{1,2})?$/.test(u.finBalance) || Math.round(Number(u.finBalance) * 100) !== u.fee)
      throw Error('话费余额校验失败。');
    return { ok: true, status: q.status, timestamp: q.timestamp, data: { respCode: d.respCode, userData: {
      flow: u.flow, flowAll: u.flowAll, flowUserd: u.flowUserd, fee: u.fee, finBalance: u.finBalance
    } } };
  }
  function openCbnResult(f, query) {
    sheetTitle.textContent = '广电流量校准';
    sheetBody.scrollTop = 0;
    sheetBody.innerHTML = '<div class="section-label">中国广电 · ' + (query ? '在线查询' : '导入查询结果') + '</div>' +
      (query ? '<p class="hero-s" id="cbnLoading">正在查询…</p>' :
        '<div class="list" style="padding:14px">' +
        '<p class="hero-s" style="line-height:1.65">' + (f && f.cbnReady ? '' : '在线查询尚未连接授权客户端。') + '选择或粘贴 qryUserInfo 响应 JSON；原文只在本页解析，不要粘贴登录信息或验证码。拿不到 JSON 时，直接返回用「手动校准」填余量更方便。</p>' +
        '<input type="file" id="cbnFile" accept=".json,application/json" style="width:100%;margin:12px 0" aria-label="选择广电结果文件">' +
        '<textarea id="cbnJson" rows="4" maxlength="131072" class="sub-input" autocomplete="off" autocapitalize="off" spellcheck="false" style="font-size:16px;resize:vertical" placeholder="粘贴查询结果 JSON" aria-label="查询结果 JSON"></textarea>' +
        '<button class="btn ghost" id="cbnPreview">预览结果</button></div>') +
      '<div id="cbnSummary" aria-live="polite"></div><p class="hero-s" id="cbnError" role="alert" style="color:#b43825"></p>' +
      '<button class="btn" style="display:none" disabled id="cbnApply">确认校准</button><button class="btn ghost" id="cbnReturn">返回</button>';
    var summary = $('#cbnSummary'), error = $('#cbnError'), apply = $('#cbnApply'), back = $('#cbnReturn');
    var text = $('#cbnJson'), file = $('#cbnFile'), preview = $('#cbnPreview'), selected = null, seq = 0;
    var active = function () { return document.contains(apply) && sheet.getAttribute('aria-hidden') !== 'true'; };
    function discard() {
      seq++; selected = null; summary.textContent = error.textContent = '';
      apply.style.display = 'none'; apply.disabled = true;
    }
    function warning(q) {
      var age = Date.now() - q.timestamp;
      if (age > 300000 || age < -30000) return '仅供预览，不能保存。请使用 5 分钟内的新查询结果。';
      if (f && (f.stale || !f.meter || !f.meter.ok)) return '流量计暂未更新，请稍后刷新。';
      if (f && Number.isFinite(f.at) && q.timestamp <= f.at) return '该结果不比现有校准新，请重新查询。';
      return '';
    }
    function render(raw) {
      discard();
      var q = readCbnResult(raw), u = q.data.userData;
      function row(title, value) { return '<div class="list-row"><span class="k">' + title + '</span><span class="v">' + esc(value) + '</span></div>'; }
      var gb = function (n) { return (n / 1048576).toFixed(2) + ' GB'; };
      summary.innerHTML = '<div class="list">' + row('剩余流量', gb(u.flow)) + row('已用 / 总量', gb(u.flowUserd) + ' / ' + gb(u.flowAll)) +
        row('话费余额', '¥' + (u.fee / 100).toFixed(2)) + row('查询时间', fmtFullTime(q.timestamp)) + '</div>';
      error.textContent = warning(q);
      if (error.textContent) return;
      summary.insertAdjacentHTML('beforeend', '<p class="hero-s">请确认这是当前数据卡的结果。保存后，F50 将从现在起按本机用量扣减。</p>');
      selected = q; apply.style.display = ''; apply.disabled = false;
    }
    function parse(value) {
      try { render(JSON.parse(value.replace(/^\uFEFF/, ''))); }
      catch (e) { discard(); error.textContent = e instanceof SyntaxError ? '无法解析，请检查 JSON 格式。' : e.message; }
    }
    if (query) {
      call('/api/flow/cbn', { action: 'query' }).then(function (q) {
        if (active()) { $('#cbnLoading').textContent = ''; render(q); }
      }).catch(function (e) { if (active()) { $('#cbnLoading').textContent = ''; error.textContent = e.message || '查询失败'; } });
    } else {
      text.oninput = function () { file.value = ''; discard(); };
      file.onchange = function () {
        discard(); text.value = '';
        var input = file.files[0], version = seq;
        if (!input) return;
        if (input.size > 131072) { error.textContent = '文件超过 128 KB，请只导入查询结果。'; return; }
        input.text().then(function (v) { if (active() && seq === version) parse(v); })
          .catch(function () { if (active() && seq === version) error.textContent = '文件读取失败'; });
      };
      preview.onclick = function () { if (text.value.trim() || !file.files.length) parse(text.value); else file.onchange(); };
    }
    back.onclick = loadFlow;
    apply.onclick = function () {
      if (!selected || apply.disabled) return;
      var msg = warning(selected);
      if (msg) { error.textContent = msg; apply.disabled = true; return; }
      apply.disabled = back.disabled = true; apply.textContent = '校准中…';
      if (text) { text.disabled = file.disabled = preview.disabled = true; text.value = ''; file.value = ''; }
      call('/api/flow/cbn', selected).then(function (saved) {
        if (!saved.ok || !isRemaining(saved)) throw Error(saved.error || '校准结果未确认，请刷新核对');
        showRemaining(saved); refreshFlowCard();
        if (active()) { toast('广电流量和余额已校准'); loadFlow(); }
      }).catch(function (e) {
        if (!active()) return;
        error.textContent = e.message || '校准未确认，请刷新核对'; back.disabled = false;
        apply.textContent = '确认校准'; apply.disabled = false;
        if (text) text.disabled = file.disabled = preview.disabled = false;
      });
    };
  }
  function manualRemaining(prefill, snap) {
    prefill = prefill || {};
    sheetTitle.textContent = '手动校准';
    sheetBody.innerHTML = '<div class="section-label">手动校准</div><div class="card" style="min-height:0">' +
      (snap ? '<p class="hero-s">' + esc(flowCarrierLine(snap)) + '</p>' : '') +
      '<label class="f-label" for="cbnLeft">剩余流量（GB）</label><input class="sub-input" id="cbnLeft" type="number" step="0.01" min="0" inputmode="decimal" value="' + esc(prefill.left == null ? '' : prefill.left) + '">' +
      '<label class="f-label" for="cbnBal">话费余额（元，可留空）</label><input class="sub-input" id="cbnBal" type="number" step="0.01" inputmode="decimal" value="' + esc(prefill.bal == null ? '' : prefill.bal) + '">' +
      '<p class="hero-s">填写运营商 App / 官方营业厅里看到的数值。保存后从此刻起按 F50 移动网络用量自动扣减。</p>' +
      '<button class="btn" id="cbnSave" style="margin-top:12px">保存校准</button><button class="btn ghost" id="cbnBack">返回</button></div>';
    $('#cbnBack').onclick = loadFlow;
    $('#cbnSave').onclick = function () {
      var left = Number($('#cbnLeft').value), bal = $('#cbnBal').value.trim();
      if (!$('#cbnLeft').value.trim() || !Number.isFinite(left) || left < 0) return toast('请填写剩余流量');
      var body = { remainingGB: left };
      if (bal !== '') { if (!Number.isFinite(Number(bal))) return toast('余额格式不对'); body.balanceYuan = Number(bal); }
      else body.balanceYuan = null;
      var btn = this; btn.disabled = true; btn.textContent = '保存中…';
      call('/api/flow', body).then(function (j) { if (j.error) throw Error(j.error); toast('已校准'); refreshFlowCard(); loadFlow(); })
        .catch(function (e) { toast(e.message || '保存失败'); btn.disabled = false; btn.textContent = '保存校准'; });
    };
  }
  function openFlow() {
    openSheet('数据流量', '<div class="hero"><div class="hero-ico purple"><svg><use href="#i-gauge"/></svg></div>' +
      '<div><div class="hero-t">读取中…</div></div></div>');
    loadFlow();
  }
  var flowSnap = null, flowCurrent = null, flowWatchGen = 0, flowSmsDeadline = 0;
  function loadFlow() {
    var entry = sheetBody.firstElementChild;
    Promise.all([apiGet('/api/flow'), apiGet('/api/flow/carrier').catch(function () { return null; })]).then(function (res) {
      if (entry !== sheetBody.firstElementChild || sheet.getAttribute('aria-hidden') === 'true') return;
      renderFlow(res[0], res[1]);
    }).catch(function (e) {
      if (entry !== sheetBody.firstElementChild || sheet.getAttribute('aria-hidden') === 'true') return;
      sheetTitle.textContent = '数据流量';
      sheetBody.innerHTML = '<div class="hero"><div class="hero-ico purple"><svg><use href="#i-gauge"/></svg></div>' +
        '<div><div class="hero-t">读取失败</div><div class="hero-s">' + esc(e.message || '') + '</div></div></div>' +
        '<button class="btn ghost" id="flowRetry">重试</button>';
      $('#flowRetry').onclick = loadFlow;
    });
  }
  function renderFlow(f, snap) {
    flowCurrent = f; if (snap) flowSnap = snap; else snap = flowSnap;
    sheetTitle.textContent = '数据流量';
    var isRem = isRemaining(f);
    var html = '';
    if (isRem) {
      showRemaining(f);
      var live = Number.isFinite(f.liveRemainingGB);
      var paused = f.meter && f.meter.tagMatch === false;
      var cn = flowCarrierName(f);
      var sub = (cn || '当前 SIM') + (live ? ' · 实时估算' : '') + (f.stale ? ' · 设备离线，显示缓存' : '');
      var meterNote = !live ? (f.stale ? '设备离线，显示上次校准结果。' : (paused ? '检测到 SIM 卡已变化，自动扣减已暂停。当前显示的是校准时的余量，请重新校准当前卡。' : '自动扣减尚未启用，当前为校准时的余量。')) : (f.meter && f.meter.ok ? '按 F50 移动网络用量自动扣减，约 30 秒更新一次；与运营商计费可能有少量偏差，建议不定期校准。' : '流量统计暂未更新，数值可能偏旧。');
      html += '<div class="hero"><div class="hero-ico purple"><svg><use href="#i-gauge"/></svg></div><div><div class="hero-t">剩余 ' + remainingNow(f).toFixed(2) + ' GB</div><div class="hero-s">' + esc(sub) + '</div></div></div>';
      html += '<div class="list"><div class="list-row"><span class="k">校准时剩余</span><span class="v">' + Number(f.remainingGB).toFixed(2) + ' GB</span></div>' +
        (live ? '<div class="list-row"><span class="k">校准后已用</span><span class="v">' + fmtMB(f.sinceUsedMB || 0) + '</span></div>' : '') +
        (Number.isFinite(f.balanceYuan) ? '<div class="list-row"><span class="k">话费余额</span><span class="v">¥' + Number(f.balanceYuan).toFixed(2) + '<span class="hero-s"> · 校准时</span></span></div>' : '') +
        '<div class="list-row"><span class="k">数据来源</span><span class="v">' + esc(flowSourceText(f)) + '</span></div>' +
        '<div class="list-row"><span class="k">校准时间</span><span class="v">' + esc(fmtFullTime(f.at)) + '</span></div></div>' +
        '<p class="hero-s">' + esc(meterNote) + '</p>';
    } else {
      var totalMB = (f.totalGB || 0) * 1024;
      var pct = totalMB > 0 ? Math.min(100, Math.round((f.usedMB || 0) / totalMB * 100)) : 0;
      var left = Math.max(0, totalMB - (f.usedMB || 0));
      html += '<div class="hero"><div class="hero-ico purple"><svg><use href="#i-gauge"/></svg></div>' +
        '<div><div class="hero-t">' + fmtMB(f.usedMB || 0) + ' / ' + f.totalGB + ' GB</div>' +
        '<div class="hero-s">已用 ' + pct + '% · 剩余 ' + fmtMB(left) + '</div></div></div>';
      html += '<div class="bar blue" style="margin:0 4px 14px"><i style="width:' + pct + '%"></i></div>';
      html += '<div class="list">' +
        '<div class="list-row"><span class="k">本月已用</span><span class="v">' + fmtMB(f.usedMB || 0) + '</span></div>' +
        '<div class="list-row"><span class="k">套餐总量</span><span class="v">' + f.totalGB + ' GB</span></div>' +
        '<div class="list-row"><span class="k">剩余</span><span class="v">' + fmtMB(left) + '</span></div>' +
        '<div class="list-row"><span class="k">月结日</span><span class="v">每月 ' + f.resetDay + ' 日</span></div>' +
        '<div class="list-row"><span class="k">数据来源</span><span class="v">' + esc(flowSourceText(f)) + '</span></div>' +
        '</div>';
    }
    html += (snap ? '<p class="hero-s" style="margin:8px 4px 0">' + esc(flowCarrierLine(snap)) + '</p>' : '<p class="hero-s" style="margin:8px 4px 0;color:#b43825">运营商信息暂不可用，请检查设备连接后重试。</p>');
    html += '<div class="section-label">校准</div>' +
      '<button class="btn" id="flowSmsOpen">短信校准（发送查询短信，读取回复）</button>' +
      '<button class="btn ghost" id="flowNetOpen">联网校准 / 官方营业厅</button>' +
      '<button class="btn ghost" id="cbnCal">手动校准（填写剩余量）</button>' +
      '<button class="btn ghost" id="flowManual">' + (isRem ? '改用套餐总量和已用量' : '手动设置（总量和已用量）') + '</button>' +
      '<button class="btn ghost" id="flowCarrierSettings">运营商与接口设置（高级）</button>';
    sheetBody.innerHTML = html;
    $('#flowSmsOpen').onclick = function () { if (snap) openFlowSms(snap); else toast('运营商信息暂不可用，请稍后重试'); };
    $('#flowNetOpen').onclick = function () { if (snap) openFlowNet(snap, f); else toast('运营商信息暂不可用，请稍后重试'); };
    $('#cbnCal').onclick = function () { manualRemaining({ left: isRem ? remainingNow(f).toFixed(2) : '', bal: Number.isFinite(f.balanceYuan) ? Number(f.balanceYuan).toFixed(2) : '' }, snap); };
    $('#flowManual').onclick = openFlowManual;
    $('#flowCarrierSettings').onclick = function () { if (snap) openCarrierSettings(snap); else openCarrierSettingsFromServer(); };
  }

  function openFlowSms(snap) {
    var gen = ++flowWatchGen;
    flowSnap = snap || flowSnap || {};
    renderFlowSms(flowSnap, gen);
  }
  function renderFlowSms(snap, gen) {
    if (gen !== flowWatchGen) return;
    sheetTitle.textContent = '短信校准';
    var prof = snap.profile || {}, sms = prof.sms || {}, job = snap.job || { status: 'idle' };
    var busy = job.status === 'sending' || job.status === 'waiting' || job.status === 'preview';
    var dis = busy ? ' disabled' : '';
    var jobHtml = '';
    if (job.status === 'sending') jobHtml = '<div class="card" style="min-height:0"><p class="hero-s" id="smsJobText">正在发送查询短信…</p></div>';
    else if (job.status === 'waiting') jobHtml = '<div class="card" style="min-height:0"><p class="hero-s" id="smsJobText">已发送，等待运营商回复（最长约 2 分钟）。本页会自动刷新，请不要重复发送。</p><p class="hero-s" id="smsPollNote"></p></div>';
    else if (job.status === 'preview' && job.candidate) {
      var c = job.candidate;
      jobHtml = '<div class="section-label">查询回复预览</div>' + flowCandidateHtml(c) +
        (!c.forCurrentSim ? '<p class="hero-s" style="color:#b43825">这条结果属于之前插过的 SIM 卡或另一个卡槽，不能保存到当前卡。</p>' : '') +
        '<p class="hero-s">确认后会以当前流量计数为基线，之后按 F50 用量自动扣减。</p>' +
        (c.forCurrentSim ? '<button class="btn" id="flowJobConfirm">确认校准</button>' : '') +
        '<p class="hero-s" id="flowJobError" role="alert" style="color:#b43825"></p>' +
        '<button class="btn ghost" id="flowJobCancel">取消</button>';
    } else if (job.status === 'failed' || job.status === 'expired') {
      jobHtml = '<div class="card" style="min-height:0"><p class="hero-s" style="color:#b43825" id="smsJobText">' + esc(job.error || (job.status === 'expired' ? '等待超时，未收到可用的查询回复。' : '查询失败')) + '</p>' +
        (job.reply ? '<p class="hero-s">运营商回复：</p><div class="pre">' + esc(job.reply) + '</div>' : '') +
        '<p class="hero-s">未修改余量。可检查指令（不同省份可能不同）后再试；不会自动重发。</p></div>';
    } else if (job.status === 'saved') {
      jobHtml = '<div class="card" style="min-height:0"><p class="hero-s">已保存，可在数据流量页查看。</p></div>';
    }
    sheetBody.innerHTML = '<div id="flowSmsPanel">' +
      '<div class="section-label">短信校准</div>' +
      '<div class="card" style="min-height:0">' +
      '<p class="hero-s">' + esc(flowCarrierLine(snap)) + '</p>' +
      '<label class="f-label" for="smsFlowNumber">查询号码</label>' +
      '<input class="sub-input" id="smsFlowNumber" type="tel" inputmode="tel" maxlength="21" autocomplete="off" placeholder="如 10086" value="' + esc(sms.number || '') + '"' + dis + '>' +
      '<label class="f-label" for="smsFlowCommand">查询指令</label>' +
      '<input class="sub-input" id="smsFlowCommand" maxlength="30" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="' + esc(sms.presetCommand ? '预设 ' + sms.presetCommand : '填写该卡支持的查询指令') + '" value="' + esc(sms.command || '') + '"' + dis + '>' +
      '<label class="f-label" for="smsFlowKeyword">回复关键词（可选）</label>' +
      '<input class="sub-input" id="smsFlowKeyword" maxlength="30" autocomplete="off" placeholder="留空自动解析；特殊回信用紧挨余量的原文关键词" value="' + esc(sms.keyword || '') + '"' + dis + '>' +
      '<p class="hero-s">将用 F50 当前 SIM 向上面的号码发送该指令，短信按运营商资费计费。只解析发件号码匹配的新回复；未识别到明确余量不会写入。预设可能因省份、套餐而异。</p>' +
      '<p class="hero-s" id="smsSendError" role="alert" style="color:#b43825"></p>' +
      (busy ? '' : '<button class="btn" id="flowSmsSend">发送查询短信</button>') +
      '</div>' + jobHtml +
      '<button class="btn ghost" id="flowSmsBack">返回数据流量</button></div>';
    if (!busy) $('#flowSmsSend').addEventListener('click', function () { smsStartFlow(snap, gen, this); });
    $('#flowSmsBack').addEventListener('click', loadFlow);
    bindFlowJob(job, gen, '#flowJobConfirm', '#flowJobCancel', '#flowJobError');
    if (job.status === 'waiting' || job.status === 'sending') {
      flowSmsDeadline = job.expireAt || (Date.now() + 130000);
      setTimeout(function () { pollFlowSms(gen); }, 2500);
    }
  }
  function smsStartFlow(snap, gen, btn) {
    var num = $('#smsFlowNumber').value.trim(), cmd = $('#smsFlowCommand').value.trim(), kw = $('#smsFlowKeyword').value.trim();
    if (!/^\+?[0-9]{3,20}$/.test(num)) return toast('查询号码格式不正确');
    if (!cmd) return toast('请填写查询指令');
    btn.disabled = true; btn.textContent = '正在发送查询短信…';
    var err = $('#smsSendError'); if (err) err.textContent = '';
    call('/api/flow/carrier', { action: 'smsStart', number: num, command: cmd, keyword: kw }).then(function (r) {
      if (gen !== flowWatchGen) return;
      if (!r || !r.job) throw Error('发送状态未确认，请返回数据流量页查看');
      var prof = snap.profile || {};
      var ns = Object.assign({}, snap, {
        job: r.job,
        profile: Object.assign({}, prof, { sms: { number: num, command: cmd, keyword: kw, isCustom: true, presetNumber: (prof.sms || {}).presetNumber || '', presetCommand: (prof.sms || {}).presetCommand || '' } }),
      });
      flowSnap = ns;
      renderFlowSms(ns, gen);
    }).catch(function (e) {
      if (gen !== flowWatchGen || !document.contains(btn)) return;
      if (err) err.textContent = (e.message || '发送失败') + '。若不确定是否已发出，请返回数据流量页查看状态，不要立即重试。';
      btn.disabled = false; btn.textContent = '发送查询短信';
    });
  }
  function pollFlowSms(gen) {
    if (gen !== flowWatchGen || !document.contains($('#flowSmsPanel'))) return;
    call('/api/flow/carrier', { action: 'smsPoll' }).then(function (snap) {
      if (gen !== flowWatchGen || !document.contains($('#flowSmsPanel'))) return;
      flowSnap = snap;
      renderFlowSms(snap, gen);
    }).catch(function (e) {
      if (gen !== flowWatchGen || !document.contains($('#flowSmsPanel'))) return;
      var note = $('#smsPollNote'); if (note) note.textContent = '暂时读取失败（' + (e.message || '网络错误') + '），稍后自动重试…';
      if (Date.now() < flowSmsDeadline + 10000) setTimeout(function () { if (gen === flowWatchGen) pollFlowSms(gen); }, 3500);
      else { flowWatchGen++; toast('读取校准状态超时，请返回数据流量页查看'); }
    });
  }
  function bindFlowJob(job, gen, confirmSel, cancelSel, errSel) {
    var confirm = $(confirmSel), cancel = $(cancelSel), err = $(errSel);
    if (confirm && job && job.candidate) confirm.onclick = function () {
      var c = job.candidate; if (!c || confirm.disabled) return;
      confirm.disabled = true; confirm.textContent = '保存中…'; if (err) err.textContent = '';
      call('/api/flow/carrier', { action: 'confirm', id: c.id }).then(function (saved) {
        if (!saved.ok || !isRemaining(saved)) throw Error(saved.error || '校准结果未确认，请刷新核对');
        flowWatchGen++;
        toast('已校准');
        refreshFlowCard();
        loadFlow();
      }).catch(function (e) {
        if (!document.contains(confirm)) return;
        confirm.disabled = false; confirm.textContent = '确认校准';
        if (err) err.textContent = e.message || '保存失败';
      });
    };
    if (cancel) cancel.onclick = function () {
      if (cancel.disabled) return;
      cancel.disabled = true; cancel.textContent = '正在取消…';
      call('/api/flow/carrier', { action: 'cancel' }).then(function () {
        if (gen !== flowWatchGen) return;
        flowWatchGen++;
        toast('已取消');
        loadFlow();
      }).catch(function (e) {
        if (!document.contains(cancel)) return;
        cancel.disabled = false; cancel.textContent = '取消';
        if (err) err.textContent = e.message || '取消失败';
      });
    };
  }
  function netJobHtml(job) {
    if (!job) return '';
    if (job.status === 'preview' && job.candidate) {
      var c = job.candidate;
      return '<div class="section-label">查询结果预览</div>' + flowCandidateHtml(c) +
        (!c.forCurrentSim ? '<p class="hero-s" style="color:#b43825">这条结果属于之前插过的 SIM 卡或另一个卡槽，不能保存到当前卡。</p>' : '') +
        '<p class="hero-s">确认后会以当前流量计数为基线，之后按 F50 用量自动扣减。</p>' +
        (c.forCurrentSim ? '<button class="btn" id="flowJobConfirm">确认校准</button>' : '') +
        '<p class="hero-s" id="flowJobError" role="alert" style="color:#b43825"></p><button class="btn ghost" id="flowJobCancel">取消</button>';
    }
    if (job.status === 'waiting' || job.status === 'sending') return '<div class="card" style="min-height:0"><p class="hero-s">当前有一条短信校准正在进行，完成或取消后再联网查询。</p><p class="hero-s" id="flowJobError" role="alert" style="color:#b43825"></p><button class="btn ghost" id="flowJobCancel">取消短信校准</button></div>';
    if (job.status === 'failed' || job.status === 'expired') return '<div class="card" style="min-height:0"><p class="hero-s" style="color:#b43825">' + esc(job.error || '上次校准未完成') + '</p></div>';
    return '';
  }
  function openFlowNet(snap, f) {
    var gen = ++flowWatchGen; flowSnap = snap; flowCurrent = f;
    sheetTitle.textContent = '联网校准';
    var prof = snap.profile || {}, api = prof.api || null, preset = null;
    (snap.presets || []).forEach(function (p) { if (p.code === prof.effectiveCarrier) preset = p; });
    var job = snap.job || { status: 'idle' };
    var html = '<div id="flowNetPanel">';
    html += '<div class="section-label">联网校准</div><div class="card" style="min-height:0">';
    html += '<p class="hero-s">' + esc(flowCarrierLine(snap)) + '</p>';
    if (api) {
      html += '<p class="hero-s" style="word-break:break-all;margin-top:8px">接口：' + esc(api.url) + '</p>';
      html += '<p class="hero-s">方式 ' + esc(api.method) + ' · 鉴权 ' + esc(apiAuthLabel(api.auth)) + (api.hasToken ? ' · 密钥已保存' : '') + ' · 流量字段 ' + esc(api.path) + '（' + esc(api.unit) + '）' + (api.balancePath ? ' · 余额字段 ' + esc(api.balancePath) : '') + '</p>';
      html += '<button class="btn" id="flowApiQuery">联网查询</button>';
      html += '<button class="btn ghost" id="flowApiConfig">修改联网接口</button>';
    } else {
      html += '<p class="hero-s" style="line-height:1.6;margin-top:8px">尚未配置当前 SIM 的联网接口。移动、联通、电信没有查到面向普通个人卡公开申请的余量查询 API；可以在高级设置接入你已有的授权 HTTPS 接口，或打开官方营业厅查看后手动校准。</p>';
      html += '<button class="btn ghost" id="flowApiConfig">配置联网接口</button>';
    }
    if (preset && preset.portal) html += '<a class="btn ghost" id="flowPortalLink" style="text-align:center;text-decoration:none" href="' + esc(preset.portal) + '" target="_blank" rel="noopener noreferrer">打开' + esc(preset.name) + '官方营业厅</a>';
    html += '<p class="hero-s">营业厅 / App 需要你自行登录查看，F50 不会获取或保存运营商网站的账号。查看后可点“手动校准”填写余量。</p>';
    html += '<button class="btn ghost" id="flowNetManual">手动校准（填写余量）</button>';
    html += '</div>';
    html += '<div class="section-label">中国广电</div><div class="card" style="min-height:0">' +
      '<p class="hero-s">可导入官方 App / 小程序查询到的 qryUserInfo 响应 JSON；拿不到 JSON 时直接用「手动校准」填余量即可。</p>' +
      (snap.cbnReady ? '<button class="btn ghost" id="cbnQuery">查询广电流量与余额</button>' : '') +
      '<button class="btn ghost" id="cbnImport">导入广电查询结果</button></div>';
    html += '<div id="flowJobArea">' + netJobHtml(job) + '</div>';
    html += '<button class="btn ghost" id="flowNetBack">返回数据流量</button></div>';
    sheetBody.innerHTML = html;
    $('#flowApiConfig').onclick = function () { openCarrierSettings(snap, 'carrierApiSection'); };
    $('#flowNetManual').onclick = function () { manualRemaining({ left: isRemaining(f) ? remainingNow(f).toFixed(2) : '', bal: Number.isFinite(f.balanceYuan) ? Number(f.balanceYuan).toFixed(2) : '' }, snap); };
    $('#flowNetBack').onclick = loadFlow;
    if ($('#flowApiQuery')) $('#flowApiQuery').onclick = function () { apiQueryUi(snap, f, gen, this); };
    if ($('#cbnQuery')) $('#cbnQuery').onclick = function () { openCbnResult(f, true); };
    $('#cbnImport').onclick = function () { openCbnResult(f, false); };
    bindFlowJob(job, gen, '#flowJobConfirm', '#flowJobCancel', '#flowJobError');
  }
  function apiQueryUi(snap, f, gen, btn) {
    btn.disabled = true; btn.textContent = '正在查询…';
    call('/api/flow/carrier', { action: 'apiQuery' }).then(function (s) {
      if (gen !== flowWatchGen || !document.contains($('#flowNetPanel'))) return;
      flowSnap = s;
      openFlowNet(s, f);
    }).catch(function (e) {
      if (gen !== flowWatchGen || !document.contains($('#flowNetPanel'))) return;
      btn.disabled = false; btn.textContent = '联网查询';
      var area = document.getElementById('flowJobArea');
      if (area) area.innerHTML = '<div class="card" style="min-height:0"><p class="hero-s" style="color:#b43825">' + esc(e.message || '联网查询失败') + '</p></div>';
    });
  }
  function carrierOptions(selected) {
    var list = [['auto', '自动识别当前 SIM'], ['cbn', '中国广电'], ['cmcc', '中国移动'], ['cucc', '中国联通'], ['ctcc', '中国电信'], ['custom', '其他 / 境外运营商']];
    return list.map(function (p) { return '<option value="' + p[0] + '"' + (p[0] === selected ? ' selected' : '') + '>' + esc(p[1]) + '</option>'; }).join('');
  }
  function apiFormHtml(api) {
    api = api || {};
    var units = [['GB', 'GB（1 GB = 1024 MB）'], ['MB', 'MB（1024² 字节）'], ['KB', 'KB（1024 字节）'], ['B', '字节 B'], ['TB', 'TB（1024 GB）'], ['GB10', 'GB10（1000³ 字节）'], ['MB10', 'MB10（1000² 字节）']];
    function opts(list, val) { return list.map(function (p) { return '<option value="' + p[0] + '"' + (p[0] === String(val) ? ' selected' : '') + '>' + esc(p[1]) + '</option>'; }).join(''); }
    var h = '';
    h += '<label class="f-label" for="apiUrl">接口地址（HTTPS）</label><input class="sub-input" id="apiUrl" type="url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="2048" placeholder="https://api.example.com/usage" value="' + esc(api.url || '') + '">';
    h += '<label class="f-label" for="apiMethod">请求方式</label><select class="sub-input" id="apiMethod"><option value="GET"' + ((api.method || 'GET') === 'GET' ? ' selected' : '') + '>GET</option><option value="POST"' + (api.method === 'POST' ? ' selected' : '') + '>POST（JSON 请求体）</option></select>';
    h += '<label class="f-label" for="apiAuth">鉴权</label><select class="sub-input" id="apiAuth"><option value="none"' + ((api.auth || 'none') === 'none' ? ' selected' : '') + '>不需要</option><option value="bearer"' + (api.auth === 'bearer' ? ' selected' : '') + '>Authorization: Bearer 密钥</option><option value="key"' + (api.auth === 'key' ? ' selected' : '') + '>X-API-Key 头</option></select>';
    h += '<label class="f-label" for="apiToken">密钥（独立填写，不会回显）</label><input class="sub-input" id="apiToken" type="password" maxlength="4096" autocomplete="new-password" placeholder="' + (api.hasToken ? '已保存；留空表示不修改' : '可选，仅保存在 F50 上') + '">';
    h += '<label class="f-label" for="apiBody">POST 请求体（JSON 对象，可选）</label><textarea class="sub-input" id="apiBody" rows="2" maxlength="16384" autocomplete="off" spellcheck="false" placeholder="仅 POST：如 {&quot;query&quot;:&quot;balance&quot;}；不要在这里写密钥">' + esc(api.body || '') + '</textarea>';
    h += '<label class="f-label" for="apiPath">剩余流量字段路径（必填）</label><input class="sub-input" id="apiPath" maxlength="256" autocomplete="off" spellcheck="false" placeholder="data.remaining" value="' + esc(api.path || '') + '">';
    h += '<label class="f-label" for="apiUnit">流量单位</label><select class="sub-input" id="apiUnit">' + opts(units, api.unit || 'GB') + '</select>';
    h += '<label class="f-label" for="apiBalancePath">余额字段路径（元，可选）</label><input class="sub-input" id="apiBalancePath" maxlength="256" autocomplete="off" spellcheck="false" placeholder="data.balance" value="' + esc(api.balancePath || '') + '">';
    h += '<label class="f-label" for="apiSuccessPath">成功标记字段（可选）</label><input class="sub-input" id="apiSuccessPath" maxlength="256" autocomplete="off" spellcheck="false" placeholder="success" value="' + esc(api.successPath || '') + '">';
    h += '<label class="f-label" for="apiSuccessValue">成功标记的值（和上一个一起填）</label><input class="sub-input" id="apiSuccessValue" maxlength="256" autocomplete="off" spellcheck="false" placeholder="true" value="' + esc(api.successValue || '') + '">';
    h += '<button class="btn" id="apiSave">保存联网接口</button><p class="hero-s" id="apiError" role="alert" style="color:#b43825"></p>';
    return h;
  }
  function cfgError(msg) { var el = $('#carrierCfgError'); if (el) el.textContent = msg || ''; }
  function openCarrierSettings(snap, focusId) {
    var gen = ++flowWatchGen; flowSnap = snap;
    sheetTitle.textContent = '流量校准 · 高级设置';
    var prof = snap.profile || {}, sms = prof.sms || {}, api = prof.api || null;
    var html = '<div id="flowCarrierPanel">';
    html += '<div class="section-label">当前 SIM 卡</div><div class="card" style="min-height:0">' +
      '<p class="hero-s" id="carrierSimLine">' + esc(flowCarrierLine(snap)) + '</p>' +
      '<label class="f-label" for="carrierSelect">运营商（按这张 SIM 保存）</label><select class="sub-input" id="carrierSelect">' + carrierOptions(prof.carrier || 'auto') + '</select>' +
      '<button class="btn ghost" id="carrierSave">保存运营商选择</button>' +
      '<p class="hero-s">识别依据是 SIM 卡的归属 PLMN（IMSI），漫游时连接的网络名称不会改变识别结果。换卡后自动使用对应卡片的设置。</p></div>';
    html += '<div class="section-label">短信校准指令（当前卡）</div><div class="card" style="min-height:0">' +
      '<label class="f-label" for="cfgSmsNumber">查询号码</label><input class="sub-input" id="cfgSmsNumber" type="tel" maxlength="21" autocomplete="off" value="' + esc(sms.number || '') + '" placeholder="如 10086">' +
      '<label class="f-label" for="cfgSmsCommand">查询指令（自定义校准代码）</label><input class="sub-input" id="cfgSmsCommand" maxlength="30" autocomplete="off" autocapitalize="characters" spellcheck="false" value="' + esc(sms.command || '') + '" placeholder="如 CXLL / 108，或境外运营商指令">' +
      '<label class="f-label" for="cfgSmsKeyword">回复关键词（可选）</label><input class="sub-input" id="cfgSmsKeyword" maxlength="30" autocomplete="off" value="' + esc(sms.keyword || '') + '" placeholder="境外短信专用：回信中紧挨剩余流量的原文">' +
      '<button class="btn ghost" id="cfgSmsSave">保存短信指令</button>' +
      '<p class="hero-s">预设：移动 10086 / CXLL；联通 10010 / CXLL；电信 10001 / 108。广电暂无已核实的通用短信指令，请填此卡实测可用的指令。回信不明确时可用回复关键词。其他境外运营商可自行填写号码、指令和关键词。</p></div>';
    html += '<div class="section-label" id="carrierApiSection">联网查询接口（当前卡，HTTPS）</div><div class="card" style="min-height:0">';
    if (api) {
      html += '<p class="hero-s" style="word-break:break-all">当前接口：' + esc(api.url) + '</p>' +
        '<p class="hero-s">方式 ' + esc(api.method) + ' · 鉴权 ' + esc(apiAuthLabel(api.auth)) + (api.hasToken ? '（密钥已保存）' : '') + ' · 流量字段 ' + esc(api.path) + '（' + esc(api.unit) + '）' + (api.balancePath ? ' · 余额字段 ' + esc(api.balancePath) : '') + '</p>' +
        '<button class="btn ghost" id="apiClear">移除当前接口</button>';
    }
    html += '<details' + (api ? '' : ' open') + ' style="margin-top:8px"><summary class="hero-s" style="cursor:pointer;padding:6px 0">' + (api ? '修改接口配置' : '填写接口配置') + '</summary>' + apiFormHtml(api) + '</details>' +
      '<p class="hero-s">把查询返回值中的剩余流量映射到 JSON 字段路径。接口只接受 HTTPS 公网域名，不能填内网或本机地址；密钥仅保存在 F50 上，页面和云端不回显已存密钥。请求不会自动带 SIM 号码或验证码，需要由你提供已获授权的服务。</p></div>';
    html += '<p class="hero-s" id="carrierCfgError" role="alert" style="color:#b43825"></p>';
    html += '<button class="btn ghost" id="carrierCfgBack">返回数据流量</button></div>';
    sheetBody.innerHTML = html;
    $('#carrierCfgBack').onclick = loadFlow;
    $('#carrierSave').onclick = function () {
      var btn = this; btn.disabled = true; cfgError('');
      call('/api/flow/carrier', { action: 'saveCarrier', carrier: $('#carrierSelect').value }).then(function (s) {
        if (gen !== flowWatchGen) return;
        toast('运营商设置已保存'); openCarrierSettings(s);
      }).catch(function (e) { if (gen !== flowWatchGen) return; btn.disabled = false; cfgError(e.message || '保存失败'); });
    };
    $('#cfgSmsSave').onclick = function () {
      var btn = this, num = $('#cfgSmsNumber').value.trim(), cmd = $('#cfgSmsCommand').value.trim(), kw = $('#cfgSmsKeyword').value.trim();
      if (!/^\+?[0-9]{3,20}$/.test(num)) { cfgError('查询号码格式不正确'); return; }
      if (!cmd) { cfgError('请填写查询指令'); return; }
      btn.disabled = true; cfgError('');
      call('/api/flow/carrier', { action: 'saveSms', number: num, command: cmd, keyword: kw }).then(function (s) {
        if (gen !== flowWatchGen) return;
        toast('短信指令已保存'); openCarrierSettings(s);
      }).catch(function (e) { if (gen !== flowWatchGen) return; btn.disabled = false; cfgError(e.message || '保存失败'); });
    };
    $('#apiSave').onclick = function () {
      var btn = this, auth = $('#apiAuth').value;
      var input = {
        url: $('#apiUrl').value.trim(), method: $('#apiMethod').value, auth: auth,
        token: auth === 'none' ? '' : $('#apiToken').value,
        body: $('#apiBody').value.trim(), path: $('#apiPath').value.trim(), unit: $('#apiUnit').value,
        balancePath: $('#apiBalancePath').value.trim(), successPath: $('#apiSuccessPath').value.trim(), successValue: $('#apiSuccessValue').value.trim()
      };
      var errEl = $('#apiError'); if (errEl) errEl.textContent = '';
      btn.disabled = true;
      call('/api/flow/carrier', { action: 'saveApi', api: input }).then(function (s) {
        if (gen !== flowWatchGen) return;
        toast('联网接口已保存'); openCarrierSettings(s);
      }).catch(function (e) { if (gen !== flowWatchGen) return; btn.disabled = false; if (errEl) errEl.textContent = e.message || '保存失败'; });
    };
    if ($('#apiClear')) $('#apiClear').onclick = function () {
      if (!window.confirm('移除当前 SIM 保存的联网接口配置？')) return;
      call('/api/flow/carrier', { action: 'saveApi', api: null }).then(function (s) {
        if (gen !== flowWatchGen) return;
        toast('已移除当前接口'); openCarrierSettings(s);
      }).catch(function (e) { if (gen !== flowWatchGen) return; cfgError(e.message || '移除失败'); });
    };
    if (focusId) { var el = document.getElementById(focusId); if (el && el.scrollIntoView) el.scrollIntoView(); }
  }
  function openCarrierSettingsFromServer(focusId) {
    var gen = ++flowWatchGen;
    openSheet('流量校准 · 高级设置', '<div class="hero"><div class="hero-ico purple"><svg><use href="#i-gauge"/></svg></div>' +
      '<div><div class="hero-t">读取中…</div></div></div>');
    apiGet('/api/flow/carrier').then(function (snap) {
      if (gen !== flowWatchGen) return;
      openCarrierSettings(snap, focusId);
    }).catch(function (e) {
      if (gen !== flowWatchGen) return;
      sheetBody.innerHTML = '<div class="hero"><div class="hero-ico purple"><svg><use href="#i-gauge"/></svg></div><div><div class="hero-t">读取失败</div><div class="hero-s">' + esc(e.message || '') + '</div></div></div><button class="btn ghost" id="cfgRetryBack">返回设置</button>';
      $('#cfgRetryBack').onclick = openSettings;
    });
  }
  function openFlowManual() {
    apiGet('/api/flow').then(function (f) {
      sheetTitle.textContent = '手动设置';
      $('#sheetBody').innerHTML = '<div class="section-label">手动设置</div>' +
        '<div class="card" style="min-height:0">' +
        '<label class="f-label">已用流量（MB）</label><input class="sub-input" id="fUsed" type="number" inputmode="decimal" value="' + (f.usedMB || 0) + '">' +
        '<label class="f-label">套餐总量（GB）</label><input class="sub-input" id="fTotal" type="number" inputmode="decimal" value="' + (f.totalGB || 0) + '">' +
        '<label class="f-label">月结日（1-28）</label><input class="sub-input" id="fDay" type="number" inputmode="numeric" value="' + (f.resetDay || 1) + '">' +
        '<p class="hero-s">这种方式只记录套餐总量和已用量，不会按移动网络用量自动扣减。需要自动扣减时请使用剩余量校准。</p>' +
        '<button class="btn" id="fSave" style="margin-top:12px">保存</button></div>';
      $('#fSave').addEventListener('click', function () {
        var body = {
          usedMB: Number($('#fUsed').value || 0),
          totalGB: Number($('#fTotal').value || 0),
          resetDay: Number($('#fDay').value || 1),
          source: 'manual'
        };
        fetch(apiUrl('/api/flow'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' })
          .then(function (r) { return r.json(); })
          .then(function (j) { if (j.ok) { toast('已保存'); refreshFlowCard(); loadFlow(); } else toast('保存失败'); })
          .catch(function () { toast('保存失败'); });
      });
    });
  }
  function refreshNetmodeText() {
    apiGet('/api/netmode').then(function (d) {
      var el = $('#netmodeText');
      if (!el) return;
      var NAMES = { WL_AND_5G: '5G/4G/3G 自动', WL_4G: '4G 优先', WCDMA_preferred: '自动', Only_WCDMA: '仅 3G', Only_GSM: '仅 2G' };
      el.textContent = NAMES[d.mode] || (d.mode || '—');
    }).catch(function () {});
  }

  function refreshFlowCard() {
    apiGet('/api/flow').then(function (f) {
      if (isRemaining(f)) return showRemaining(f);
      delete $('#flowText').dataset.snapshot;
      var wrap = $('#flowBar') && $('#flowBar').parentElement; if (wrap) wrap.style.display = '';
      var el = $('#flowText'); if (el) el.textContent = '已用:' + fmtMB(f.usedMB || 0);
      var bar = $('#flowBar'); if (bar) bar.style.width = Math.min(100, Math.round((f.usedMB || 0) / Math.max(1, (f.totalGB || 0) * 1024) * 100)) + '%';
    }).catch(function () {});
  }

  /* ---------- 接入设备 ---------- */
  var clientsPending = null;
  function fetchClients() {
    if (clientsPending) return clientsPending;
    clientsPending = apiGet('/api/clients').then(function (d) {
      if (d.error || !Array.isArray(d.clients)) throw new Error(d.error || '设备列表读取失败');
      $('#clientCount').textContent = d.clients.length;
      return d.clients;
    }).catch(function (e) { $('#clientCount').textContent = '—'; throw e; }).finally(function () { clientsPending = null; });
    return clientsPending;
  }
  function refreshClientsCard() { return fetchClients().catch(function () {}); }

  function openClients() {
    openSheet('接入设备', '<div class="hero"><div class="hero-ico blue"><svg><use href="#i-devices"/></svg></div>' +
      '<div><div class="hero-t">读取中…</div><div class="hero-s">正在读取在线设备</div></div></div>');
    fetchClients().then(function (list) {
      if ($('#sheetTitle').textContent !== '接入设备') return;
      var html = '<div class="hero"><div class="hero-ico blue"><svg><use href="#i-devices"/></svg></div>' +
        '<div><div class="hero-t">' + list.length + ' 台设备在线</div><div class="hero-s">设备名称与 IP 地址</div></div></div>';
      html += '<div class="list">';
      if (!list.length) html += '<div class="list-row"><span class="k">暂无设备</span></div>';
      list.forEach(function (c) {
        html += '<div class="list-row"><span class="k">' + esc(c.name || '未知设备') + '<div class="hero-s">' + esc(c.ip) + '</div></span><span class="v mono">' + esc(c.mac) + '</span></div>';
      });
      html += '</div><button class="btn ghost" id="cliRefresh">刷新</button>';
      $('#sheetBody').innerHTML = html;
      $('#cliRefresh').addEventListener('click', openClients);
    }).catch(function (e) {
      $('#sheetBody').innerHTML = '<div class="hero"><div class="hero-ico blue"><svg><use href="#i-devices"/></svg></div>' +
        '<div><div class="hero-t">读取失败</div><div class="hero-s">' + esc(e.message || '') + '</div></div></div>' +
        '<button class="btn" id="cliRefresh2">重试</button>';
      $('#cliRefresh2').addEventListener('click', openClients);
    });
  }

  /* ---------- 存储 / Samba ---------- */
  function openStorage() {
    openSheet('我的存储', '<div class="hero"><div class="hero-ico stash"><svg><use href="#i-disk"/></svg></div>' +
      '<div><div class="hero-t">读取中…</div></div></div>');
    apiGet('/api/storage').then(function (d) {
      var html = '<div class="hero"><div class="hero-ico stash"><svg><use href="#i-disk"/></svg></div>' +
        '<div><div class="hero-t">' + d.usedGB.toFixed(2) + ' / ' + d.totalGB.toFixed(0) + ' GB</div>' +
        '<div class="hero-s">已用 ' + d.pct + '% · 可用 ' + d.freeGB.toFixed(2) + ' GB</div></div></div>';
      html += '<div class="bar blue" style="margin:0 4px 14px"><i style="width:' + d.pct + '%"></i></div>';
      html += '<div class="section-label">容量</div><div class="list">' +
        '<div class="list-row"><span class="k">总容量</span><span class="v">' + d.totalGB.toFixed(2) + ' GB</span></div>' +
        '<div class="list-row"><span class="k">已使用</span><span class="v">' + d.usedGB.toFixed(2) + ' GB</span></div>' +
        '<div class="list-row"><span class="k">可用</span><span class="v">' + d.freeGB.toFixed(2) + ' GB</span></div>' +
        '</div>';
      html += '<div class="section-label">Samba 共享</div><div class="list">' +
        '<div class="list-row"><span class="k">运行状态</span><span class="v" style="color:#22c55e">运行中</span></div>' +
        '<div class="list-row"><span class="k">访问地址</span><span class="v mono">\\\\' + d.smbHost + '</span></div>' +
        '<div class="list-row"><span class="k">端口</span><span class="v mono">139 / 445</span></div>' +
        '</div>';
      html += '<div class="section-label">连接方式</div><div class="list">' +
        '<div class="list-row"><span class="k">Windows</span><span class="v mono">\\\\' + d.smbHost + '\\F50-Pro</span></div>' +
        '<div class="list-row"><span class="k">macOS / iOS</span><span class="v mono">smb://' + d.smbHost + '/F50-Pro</span></div>' +
        '</div><div class="hero-s" style="margin:8px 4px 0">共享为 guest 访问，无需密码。共享目录：DCIM。</div>' +
        '<button class="btn" id="sambaOpen" style="margin-top:12px">一键打开共享</button>';
      $('#sheetBody').innerHTML = html;
      $('#sambaOpen').addEventListener('click', function () {
        var ua = navigator.userAgent || '';
        var isWin = /Windows/i.test(ua);
        var isApple = /iPhone|iPad|Macintosh/i.test(ua);
        if (isWin) {
          /* Windows: open the UNC share in Explorer */
          window.location.href = 'file://' + d.smbHost + '/F50-Pro';
        } else if (isApple) {
          /* macOS / iOS: hand smb:// to Finder */
          window.location.href = 'smb://' + d.smbHost + '/F50-Pro';
        } else {
          toast('当前设备不支持一键打开，请手动输入上面的地址');
        }
      });
    }).catch(function (e) {
      $('#sheetBody').innerHTML = '<div class="hero"><div class="hero-ico stash"><svg><use href="#i-disk"/></svg></div>' +
        '<div><div class="hero-t">读取失败</div><div class="hero-s">' + esc(e.message || '') + '</div></div></div>';
    });
  }

  /* ---------- 使用指南 ---------- */
  function openGuide() {
    openSheet('使用指南', '' +
      '<div class="hero"><div class="hero-ico stash"><svg><use href="#i-book"/></svg></div>' +
      '<div><div class="hero-t">F50 Pro 控制台</div><div class="hero-s">一个页面管完随身路由</div></div></div>' +
      '<div class="section-label">Wi-Fi</div>' +
      '<div class="list">' +
      '<div class="list-row"><span class="k">查看 / 修改 Wi-Fi 名称与密码，切换 2.4G / 5G 频段</span></div>' +
      '<div class="list-row"><span class="k">右侧二维码扫码即可让手机连上</span></div>' +
      '</div>' +
      '<div class="section-label">网络</div>' +
      '<div class="list">' +
      '<div class="list-row"><span class="k">流量用量、信号状态、上下行实时速率</span></div>' +
      '<div class="list-row"><span class="k">数据卡管理：查看当前卡槽并一键切换 SIM1 / SIM2</span></div>' +
      '<div class="list-row"><span class="k">网络测速、诊断与移动数据开关</span></div>' +
      '</div>' +
      '<div class="section-label">设备</div>' +
      '<div class="list">' +
      '<div class="list-row"><span class="k">接入设备列表（IP / MAC）</span></div>' +
      '<div class="list-row"><span class="k">存储用量与 Samba 共享管理</span></div>' +
      '<div class="list-row"><span class="k">短信收发记录，支持后台推送提醒</span></div>' +
      '<div class="list-row"><span class="k">重启设备、上线通知</span></div>' +
      '</div>' +
      '<div class="section-label">自建功能</div>' +
      '<div class="list">' +
      '<div class="list-row"><span class="k">eSIM 管理：查看 / 切换可写卡配置</span></div>' +
      '<div class="list-row"><span class="k">终端：网页直接开 OpenClaw</span></div>' +
      '<div class="list-row"><span class="k">高级后台：UFI-TOOLS / eSIM 管理</span></div>' +
      '</div>' +
      '<div class="section-label">安装</div>' +
      '<div class="list">' +
      '<div class="list-row"><span class="k">iOS：Safari 分享 → 添加到主屏幕</span></div>' +
      '<div class="list-row"><span class="k">Android：Chrome 菜单 → 添加到主屏幕</span></div>' +
      '</div>');
  }

  /* ---------- 数据卡 ---------- */
  var simPoll = null;
  function simBusy(d) {
    return ['starting','switching','waiting_rollback','rolling_back'].indexOf((d.job || {}).status) >= 0;
  }
  function loadSimMini() {
    var box = $('#simMini');
    if (!box) return;
    apiGet('/api/sim').then(function (d) {
      if (d.error) throw new Error(d.error);
      var current = (d.slots || []).filter(function (s) { return s.selected; })[0];
      var label = current ? 'SIM' + current.slot : ('卡槽 ' + (d.currentSlot || '未知'));
      if (d.operator) { var carrier = d.operator.match(/^(中国移动|中国联通|中国电信|中国广电)/); label += ' ' + (carrier ? carrier[0] : d.operator); }
      box.textContent = label;
      var text = $('#simText'); if (text) text.textContent = label;
    }).catch(function () { box.textContent = '卡槽状态暂不可用'; });
  }
  function bindSimNumber(slot) {
    var input=$('#simNumber'), save=$('#simNumberSave'), note=$('#simNumberNote');
    function sync(write) {
      var body={slot:slot};
      if(write){
        body.number=input.value.replace(/[\s-]/g,'');
        if(body.number&&!/^\+?[0-9]{5,15}$/.test(body.number)){note.textContent='请输入 5–15 位数字，可带 + 区号';return;}
        if(!body.number&&!confirm('清空当前卡槽保存的手机号？'))return;
      }
      input.disabled=save.disabled=true;
      note.textContent=write?'保存中…':'正在读取…';
      call('/api/sim/number',body).then(function(d){
        if(!input.isConnected)return;
        if(d.error||d.slot!==slot||typeof d.number!=='string'||(write&&body.number!==d.number))throw Error();
        input.value=d.number;input.disabled=save.disabled=false;
        note.textContent=(write?'已保存 · ':'')+'按卡槽记录，换卡后请手动更新。留空保存可清除。';
      }).catch(function(){if(!input.isConnected)return;note.textContent=write?'保存未确认，请刷新核对':'读取失败，请刷新卡槽状态';if(write)input.disabled=save.disabled=false;});
    }
    save.onclick=function(){sync(true)};sync(false);
  }
  function openSim() {
    openSheet('数据卡管理', '<p class="sim-tip">正在读取物理 SIM 卡槽…</p>');
    loadSim();
  }
  function scheduleSimRefresh() {
    clearTimeout(simPoll);
    simPoll = setTimeout(function () {
      if ($('#sheetTitle').textContent === '数据卡管理' && $('#sheet').classList.contains('show')) loadSim();
    }, 6000);
  }
  function loadSim() {
    clearTimeout(simPoll);
    apiGet('/api/sim').then(function (d) {
      if (d.error) throw new Error(d.error);
      var slots = d.slots || [], busy = simBusy(d);
      var current = slots.filter(function (s) { return s.selected; })[0];
      var html = '<div class="hero"><div class="hero-ico esim"><svg><use href="#i-sim"/></svg></div><div><div class="hero-t">' + esc((current ? current.name : '原厂卡槽 ' + (d.currentSlot || '未知')) + (d.operator ? ' · ' + d.operator : '')) + '</div><div class="hero-s">当前所选卡槽 · ' + esc(d.network || '网络未注册') + '</div></div></div>';
      var numberSlot=String(d.currentSlot||'');
      if (!busy && ['11','12'].includes(numberSlot)) html += '<div class="section-label"><label for="simNumber">当前手机号</label></div><div style="display:flex;align-items:center;gap:10px"><input class="sub-input" style="min-width:0;flex:1;margin:0;font-size:16px" id="simNumber" type="tel" autocomplete="off" placeholder="未设置" maxlength="22" disabled><button class="btn" id="simNumberSave" style="width:auto;margin:0;padding:0 20px" disabled>保存</button></div><p class="sim-tip" id="simNumberNote" aria-live="polite"></p>';
      html += '<div class="section-label">物理卡槽</div><div class="list">';
      slots.forEach(function (slot) {
        html += '<div class="list-row sim-row' + (slot.selected ? ' on' : '') + '" data-slot="' + esc(slot.id) + '"><span class="k">' + esc(slot.name) + '<span class="sim-sub">' + (slot.selected ? (d.operator || '运营商暂未上报') + ' · 设备当前选择此槽' : '未选中 · 插卡及服务状态需切换后检测') + '</span></span><span class="node-delay' + (slot.selected ? ' good' : '') + '">' + (slot.selected ? '当前所选' : busy ? '处理中' : '切换') + '</span></div>';
      });
      html += '</div><p class="sim-tip">切卡会短暂断网。目标卡未确认联网，120 秒后自动恢复原卡槽。物理卡槽与 Android 订阅编号不同；未选中的卡不能预判是否有服务。</p>';
      if (d.job && d.job.status !== 'idle') html += '<p class="sim-tip">' + esc(d.job.message || d.job.status) + '</p>';
      html += '<button class="btn ghost" id="simRefresh">刷新卡槽状态</button>';
      if ($('#sheetTitle').textContent !== '数据卡管理') return;
      $('#sheetBody').innerHTML = html;
      if ($('#simNumber')) bindSimNumber(numberSlot);
      $$('#sheetBody .sim-row').forEach(function (row) {
        row.addEventListener('click', function () {
          if (busy || row.classList.contains('on')) return;
          var slot = row.getAttribute('data-slot');
          if (!confirm('切换到 SIM ' + (slot === '11' ? '1' : '2') + '？\n网络会短暂中断；请确保已插卡。120 秒内未确认联网会自动回退。')) return;
          row.querySelector('.node-delay').textContent = '提交中';
          busy = true;
          apiPost('/api/sim/switch?slot=' + encodeURIComponent(slot)).then(function (result) {
            if (result.error) throw new Error(result.error);
            toast(result.message || '切换已提交，等待设备重新联网');
            loadSim(); loadSimMini();
          }).catch(function () {
            toast('未能收到确认，可能正在切卡；请勿重复提交，等待自动回退后刷新');
            scheduleSimRefresh();
          });
        });
      });
      $('#simRefresh').addEventListener('click', loadSim);
      if (busy) scheduleSimRefresh();
    }).catch(function (e) {
      if ($('#sheetTitle').textContent !== '数据卡管理') return;
      $('#sheetBody').innerHTML = '<p class="sim-tip">暂时无法读取：' + esc(e.message) + '。如正在切卡，请等待 120 秒自动回退；本地 Wi-Fi 网页仍可尝试访问。</p><button class="btn ghost" id="simRetry">重新读取</button>';
      $('#simRetry').addEventListener('click', loadSim);
      scheduleSimRefresh();
    });
  }

  /* ---------- 测速 / 诊断 / 网络模式 ---------- */
  var speedBusy = false;
  function openCells() {
    openSheet('基站数据', '<div class="sms-toolbar"><button class="btn" id="cellsRefresh">刷新数据</button></div><div id="cellsData">读取中…</div>');
    function readCells() {
      var button=$('#cellsRefresh');if(!button)return;button.disabled=true;button.textContent='读取中…';
      apiGet('/api/cells').then(function(d){
        if(!$('#cellsData'))return;if(d.error)throw Error(d.error);
        function value(v,unit){return v!==undefined&&v!==null&&v!==''?esc(v)+(unit?' '+unit:''):'—';}
        function card(c,serving){var html='<div class="card cell-card"><div class="cell-heading"><b>'+esc(c.type||'未知制式')+' · '+(c.type==='5G'?'n':'B')+value(c.band)+'</b><span class="hero-s">'+(serving?(c.registered?'已注册':'系统上报 / 未注册'):'邻区')+'</span></div><div class="cell-grid">';
          var fields=[['PCI',c.pci],['频点 ARFCN',c.earfcn],['RSRP',value(c.rsrp,'dBm')],['RSRQ',value(c.rsrq,'dB')],['SINR',value(c.sinr,'dB')]];
          if(serving)fields=fields.concat([['小区 ID',c.cellId],['TAC',c.tac],['PLMN',c.mcc&&c.mnc?c.mcc+' / '+c.mnc:'']]);
          fields.forEach(function(f){html+='<div><span class="hero-s">'+f[0]+'</span><div class="mono">'+(f[0]==='RSRP'||f[0]==='RSRQ'||f[0]==='SINR'?f[1]:value(f[1]))+'</div></div>';});return html+'</div></div>';}
        var html='<div class="hero"><div class="hero-ico esim"><svg><use href="#i-globe"/></svg></div><div><div class="hero-t">'+esc(d.network||'蜂窝网络')+'</div><div class="hero-s">更新于 '+new Date(d.at).toLocaleTimeString('zh-CN',{hour12:false})+'</div></div></div><p class="hero-s">系统最近上报的数据；刷新不触发扫网。空值显示 —，不代表信号为零。</p>';
        if(d.warning)html+='<p class="hero-s">'+esc(d.warning)+'</p>';
        html+='<div class="section-label">当前小区</div>'+(d.current||[]).map(function(c){return card(c,true);}).join('');if(!(d.current||[]).length)html+='<p class="hero-s">暂无当前小区数据</p>';
        html+='<div class="section-label">邻区基站 · '+(d.neighbors||[]).length+' 个</div>'+(d.neighbors||[]).map(function(c){return card(c,false);}).join('');if(!(d.neighbors||[]).length)html+='<p class="hero-s">设备尚未上报邻区</p>';
        $('#cellsData').innerHTML=html;
      }).catch(function(e){if($('#cellsData'))$('#cellsData').textContent='读取失败：'+e.message;}).finally(function(){if($('#cellsRefresh')){$('#cellsRefresh').disabled=false;$('#cellsRefresh').textContent='刷新数据';}});
    }
    $('#cellsRefresh').onclick=readCells;readCells();
  }
  function networkSheet(speed, html) {
    function tab(id, label, active) {
      return '<button id="'+id+'" class="btn'+(active?'':' ghost')+'" aria-pressed="'+active+'">'+label+'</button>';
    }
    openSheet('诊断与测速', '<div class="btn-row" style="margin:0 0 16px">'+tab('diagTab','网络诊断',!speed)+tab('speedTab','网络测速',speed)+'</div><div id="netToolBody">'+html+'</div>');
    if (speed) $('#diagTab').onclick=openDiag;
    else $('#speedTab').onclick=openSpeed;
    return $('#netToolBody');
  }
  function openSpeed() {
    var config = {}; try { config = JSON.parse(localStorage.getItem('f50-speed-urls') || '{}'); } catch(e) {}
    networkSheet(true, '<div class="hero"><div class="hero-ico esim"><svg><use href="#i-gauge"/></svg></div><div><div class="hero-t" id="spVal">上下行测速</div><div class="hero-s">由热点设备直连测速，消耗套餐流量</div></div></div><label class="f-label">下载测速网址</label><input class="sub-input" id="speedDown" type="url"><label class="f-label">上传测速网址（需支持 POST）</label><input class="sub-input" id="speedUp" type="url"><p class="hero-s">默认约消耗 12 MB；自定义下载限制 30 MB、每方向最长 10 秒。速率单位 Mbps。</p><button class="btn" id="runSpeed">'+(speedBusy?'测速中…':'开始测速')+'</button><div class="section-label">测速记录（最多100条）</div><div id="speedHistory">读取中…</div>');
    $('#speedDown').value=config.down||'https://speed.cloudflare.com/__down?bytes=10000000';
    $('#speedUp').value=config.up||'https://speed.cloudflare.com/__up';
    $('#runSpeed').disabled=speedBusy;
    function history() {apiGet('/api/speed').then(function(d){if(!$('#speedHistory'))return;if(d.error)throw Error(d.error);$('#speedHistory').innerHTML=(d.items||[]).map(function(v){return '<div class="list-row"><div><b>↓ '+esc(v.down)+' · ↑ '+esc(v.up)+' Mbps</b><div class="hero-s">'+new Date(v.at).toLocaleString()+'</div><details><summary>测速地址</summary><div class="hero-s speed-url">下载：'+esc(v.downloadUrl)+'<br>上传：'+esc(v.uploadUrl)+'</div></details></div><button class="history-delete" data-id="'+esc(v.id)+'" aria-label="删除该条记录">删除</button></div>';}).join('')||'<p class="hero-s">暂无测速记录</p>';$$('.history-delete').forEach(function(el){el.onclick=function(){if(!confirm('删除这条测速记录？'))return;call('/api/speed/delete',{id:el.dataset.id}).then(function(d){if(d.error)throw Error(d.error);history();}).catch(function(e){toast(e.message);});};});}).catch(function(e){if($('#speedHistory'))$('#speedHistory').textContent='读取失败：'+e.message;});}
    history();
    $('#runSpeed').onclick=function(){var down=$('#speedDown').value.trim(),up=$('#speedUp').value.trim();if(!/^https?:\/\//i.test(down)||!/^https?:\/\//i.test(up))return toast('请输入 HTTP/HTTPS 地址');try{localStorage.setItem('f50-speed-urls',JSON.stringify({down:down,up:up}));}catch(e){}speedBusy=true;this.disabled=true;this.textContent='上下行测速中…';call('/api/speed/run',{downloadUrl:down,uploadUrl:up}).then(function(d){if(d.error)throw Error(d.error);if($('#spVal'))$('#spVal').textContent='↓ '+d.down+' · ↑ '+d.up+' Mbps';if($('#speedHistory'))history();toast('测速完成，记录已保存');}).catch(function(e){toast(e.message);}).finally(function(){speedBusy=false;if($('#runSpeed')){$('#runSpeed').disabled=false;$('#runSpeed').textContent='重新测速';}});};
  }
  function openUU() {
    openSheet('UU 游戏加速', '<div id="uuState">读取中…</div>');
    apiGet('/api/uu').then(function(d){if(!$('#uuState'))return;if(d.error)throw Error(d.error);$('#uuState').innerHTML='<div class="hero"><div><div class="hero-t">'+(d.running?'UU 插件运行中':d.installed?'UU 已安装 · 已停止':'尚未安装')+'</div><p class="hero-s">版本 '+esc(d.version)+' · '+esc(d.interface)+'</p></div></div><p>'+esc(d.binding)+'</p><p class="hero-s">运行中仅代表插件进程，不代表已绑定或已开启游戏加速。</p><div class="btn-row"><button class="btn" id="uuToggle">'+(d.running?'停止插件':'启动插件')+'</button><button class="btn ghost" id="uuRefresh">刷新</button></div><a class="btn ghost" href="https://uu.163.com/" target="_blank" rel="noopener">下载 UU 官方 App</a>';$('#uuRefresh').onclick=openUU;$('#uuToggle').onclick=function(){this.disabled=true;call('/api/uu/'+(d.running?'stop':'start'),{}).then(function(x){if(x.error)throw Error(x.error);openUU();}).catch(function(e){toast(e.message);if($('#uuToggle'))$('#uuToggle').disabled=false;});};}).catch(function(e){if($('#uuState'))$('#uuState').textContent=e.message;});
  }

  function openDiag() {
    var panel = networkSheet(false,
      '<div class="hero"><div class="hero-ico purple"><svg><use href="#i-pulse"/></svg></div>' +
      '<div><div class="hero-t">检测中…</div><div class="hero-s">正在 ping 网关与公网</div></div></div>');
    apiGet('/api/diag').then(function (d) {
      if (d.error) throw new Error(d.error);
      var raw = String(d.raw || '');
      var lanPart = raw.split('WAN:')[0].split('LAN:')[1] || '';
      var wanPart = raw.split('WAN:')[1] || '';
      function loss(x) { var m = x.match(/(\d+)% packet loss/); return m ? Number(m[1]) : null; }
      function rtt(x) { var m = x.match(/= [\d.]+\/([\d.]+)\//); return m ? m[1] + ' ms' : '—'; }
      var lanL = loss(lanPart), wanL = loss(wanPart);
      var pubRaw = (raw.split('PUBLIC:')[1] || '').trim(), geo = null;
      try { geo = JSON.parse(pubRaw); } catch (e) { geo = null; }
      var geoHtml = '';
      if (geo && geo.ip) {
        var cc = String(geo.country || '').toUpperCase();
        var flag = /^[A-Z]{2}$/.test(cc) ? String.fromCodePoint.apply(null, cc.split('').map(function (c) { return 0x1F1E6 + c.charCodeAt(0) - 65; })) : '';
        var place = [geo.city, geo.region, geo.country].filter(function (x, i, a) { return x && a.indexOf(x) === i; }).join(' · ');
        if (flag) place = flag + ' ' + place;
        geoHtml = '<div class="list" style="margin-top:12px">' +
          '<div class="list-row"><div>公网 IP</div><div class="hero-s">' + esc(geo.ip) + '</div></div>' +
          '<div class="list-row"><div>出口归属地</div><div class="hero-s">' + esc(place || '未知') + '</div></div>' +
          '<div class="list-row"><div>运营商 / ASN</div><div class="hero-s">' + esc(geo.org || '未知') + '</div></div>' +
          '<div class="list-row"><div>时区</div><div class="hero-s">' + esc(geo.timezone || '未知') + '</div></div>' +
          '</div><div class="hero-s" style="margin-top:6px">归属地是 ipinfo 对出口 IP 的判断，若显示海外，通常是运营商或代理的海外出口，不一定是设备所在地。</div>';
      } else {
        geoHtml = '<div class="list" style="margin-top:12px"><div class="list-row"><div>公网 IP 信息</div><div class="hero-s">查询失败（当前无法访问 ipinfo）</div></div></div>';
      }
      var ok = lanL === 0 && wanL !== null && wanL <= 20;
      var title = ok ? '网络正常' : (lanL !== 0 ? '局域网网关不通' : '公网异常');
      var color = ok ? '#22c55e' : '#ef4444';
      function row(label, l, x) {
        var v = l === null ? '无响应' : (l + '% 丢包 · 平均 ' + rtt(x));
        return '<div class="list-row"><div>' + label + '</div><div class="hero-s">' + esc(v) + '</div></div>';
      }
      if (!panel.isConnected) return;
      panel.innerHTML =
        '<div class="hero"><div class="hero-ico purple"><svg><use href="#i-pulse"/></svg></div>' +
        '<div><div class="hero-t" style="color:' + color + '">' + title + '</div>' +
        '<div class="hero-s">网关 + 公网连通性检测</div></div></div>' +
        '<div class="list">' + row('局域网网关 192.168.0.1', lanL, lanPart) + row('公网 223.5.5.5', wanL, wanPart) + '</div>' + geoHtml +
        '<button class="btn ghost" id="diagAgain">重新检测</button>';
      $('#diagAgain').addEventListener('click', openDiag);
    }).catch(function (e) {
      if (!panel.isConnected) return;
      panel.innerHTML = '<div class="hero"><div class="hero-ico purple"><svg><use href="#i-pulse"/></svg></div>' +
        '<div><div class="hero-t">检测失败</div><div class="hero-s">' + esc(e.message || '') + '</div></div></div>' +
        '<button class="btn" id="diagAgain2">重试</button>';
      $('#diagAgain2').addEventListener('click', openDiag);
    });
  }

  function openNetMode() {
    apiGet('/api/netmode').then(function (d) {
      var m = String(d.mode || '');
      var opts = [['WCDMA_preferred', '自动（推荐）'], ['Only_WCDMA', '仅 3G'], ['Only_GSM', '仅 2G']];
      var NAMES = { WL_AND_5G: '5G / 4G / 3G 自动', WL_4G: '4G 优先', WCDMA_preferred: '自动', Only_WCDMA: '仅 3G', Only_GSM: '仅 2G' };
      var curName = NAMES[m] || (m || '自动');
      var html = '<div class="hero"><div class="hero-ico blue"><svg><use href="#i-globe"/></svg></div>' +
        '<div><div class="hero-t">网络模式</div><div class="hero-s">当前：' + esc(curName) + '</div></div></div>';
      html += '<div class="list">';
      opts.forEach(function (o) {
        var on = o[0] === m;
        html += '<div class="list-row mode-row" data-v="' + o[0] + '"><span class="k">' + o[1] + '</span>' +
          '<span class="node-delay' + (on ? ' good' : '') + '">' + (on ? '使用中' : '切换') + '</span></div>';
      });
      html += '</div><p class="sim-tip">这台机器的网管只开放「自动 / 仅 3G / 仅 2G」三档；5G/4G 由基带自动选择（当前是 5G SA）。修改后射频会重新注册，期间短暂断网。</p>';
      $('#sheetBody').innerHTML = html;
      $$('#sheetBody .mode-row').forEach(function (row) {
        row.addEventListener('click', function () {
          var v = row.getAttribute('data-v');
          if (v === m) return;
          row.querySelector('.node-delay').textContent = '切换中';
          fetch(apiUrl('/api/netmode?mode=' + ({ WCDMA_preferred: 'auto', Only_WCDMA: '3g', Only_GSM: '2g' }[v] || 'auto')), { credentials: 'same-origin' })
            .then(function (r) { return r.json(); })
            .then(function (j) { toast(j.error ? '设置失败' : '已设置，等待生效'); setTimeout(openNetMode, 1500); })
            .catch(function () { toast('设置失败'); });
        });
      });
    }).catch(function (e) {
      $('#sheetBody').innerHTML = '<div class="hero"><div class="hero-ico blue"><svg><use href="#i-globe"/></svg></div>' +
        '<div><div class="hero-t">读取失败</div><div class="hero-s">' + esc(e.message || '') + '</div></div></div>';
    });
  }

  function openPhone() {
    openSheet('电话', '<div class="sms-toolbar"><button class="btn" id="phoneDial">拨号</button><button class="btn ghost" id="phoneEnd">挂断</button><button class="btn ghost" id="phoneRefresh">刷新</button></div><label class="f-label" for="phoneNumber">电话号码</label><input id="phoneNumber" class="sub-input" type="tel" placeholder="输入电话号码"><p class="hero-s">通过设备 SIM 卡拨号，当前不支持在网页收听或讲话。</p><div class="section-label">通话记录</div><div id="phoneLogs">读取中…</div>');
    $('#phoneDial').onclick = function () {
      var n = $('#phoneNumber').value.trim();
      if (!/^\+?[0-9]{3,20}$/.test(n)) return toast('请输入正确号码');
      if (!confirm('使用设备 SIM 卡拨打 ' + n + '？当前网页不提供语音。')) return;
      var b = this; b.disabled = true;
      call('/api/phone/dial', {number:n}).then(function(d){toast(d.error || d.message);}).catch(function(e){toast(e.message);}).finally(function(){b.disabled=false;});
    };
    $('#phoneEnd').onclick = function () {call('/api/phone/hangup',{}).then(function(d){toast(d.error || '挂断请求已提交');}).catch(function(e){toast(e.message);});};
    $('#phoneRefresh').onclick = openPhone;
    apiGet('/api/phone').then(function(d){
      if (!$('#phoneLogs')) return;
      if(d.error) throw new Error(d.error);
      $('#phoneLogs').innerHTML=(d.items||[]).map(function(m){return '<div class="list-row"><div>'+esc(m.number)+'<div class="hero-s">'+({1:'来电',2:'去电',3:'未接',5:'拒接'}[m.type]||'通话')+' · '+fmtTime(Number(m.time))+' · '+esc(m.duration)+' 秒</div></div></div>';}).join('') || '<p class="hero-s">暂无通话记录</p>';
    }).catch(function(e){if($('#phoneLogs')) $('#phoneLogs').textContent='读取失败：'+e.message;});
  }
  var customFeatures = {esim:'eSIM',game:'UU 游戏加速'};
  function featureOn(k) {try{return localStorage.getItem('f50-visible-v2-'+k)!=='off';}catch(e){return true;}}
  function applyFeatures() {Object.keys(customFeatures).forEach(function(k){var el=$('#'+k+'Card');if(el)el.hidden=!featureOn(k);});
    if(localAccess) $('#dsCard .tool-desc').textContent='云端对话 · 需联网';}
  /* ---------- 设置 ---------- */
  function openSettings() {
    openSheet('设置', '<div class="section-label">工具</div><button class="btn ghost" id="settingsDiag">网络诊断</button>' +
      '<div class="section-label">流量校准</div><button class="btn ghost" id="settingsFlowCarrier">高级设置：运营商、短信指令与联网接口</button>' +
      '<p class="hero-s">按插入的 SIM 卡自动识别运营商；可手动改选，配置短信查询指令或自己的 HTTPS 查询接口。</p>' +
      '<div class="section-label">自定义功能</div><p class="hero-s">默认显示；开关控制此浏览器中的功能入口，不停止设备已有服务。</p><div class="list">' + Object.keys(customFeatures).map(function(k){return '<label class="list-row"><span>'+customFeatures[k]+'</span><input type="checkbox" data-feature="'+k+'" '+(featureOn(k)?'checked':'')+'></label>';}).join('') + '</div>' +
      '<div class="section-label">通知</div><div class="list"><label class="list-row"><span class="k">上线通知</span><input type="checkbox" id="settingsOnline" ' + (state.switches.online ? 'checked' : '') + '></label></div>' +
      '<div class="section-label">访问方式</div><a class="btn ghost" href="' + switchUrl + '">' + switchLabel + '</a><p class="hero-s">局域网直连需连接 F50 Wi-Fi，不依赖公网。两端可能需要分别登录。</p>' +
      '<div class="section-label">设备连接</div>' +
      '<div class="list">' +
      '<div class="list-row"><span class="k">局域网地址</span><span class="v mono">192.168.0.1</span></div>' +
      '<div class="list-row"><span class="k">Web 服务端口</span><span class="v mono">8090</span></div>' +
      '<div class="list-row"><span class="k">数据状态</span><span class="v">' + (state.online ? '已连接（实时）' : '演示数据') + '</span></div>' +
      '<div class="list-row"><span class="k">电量</span><span class="v">' + (state.battery != null ? state.battery + '%' : '—') + '</span></div>' +
      '<div class="list-row"><span class="k">已运行</span><span class="v">' + (state.uptime || '—') + '</span></div>' +
      '</div>' +
      '<div class="section-label">高级后台</div>' +
      '<div class="list">' +
      '<a class="list-row" style="display:' + (featureOn('esim') ? '' : 'none') + '" href="http://192.168.0.1:33778" target="_blank" rel="noopener"><span class="k">eSIM 管理</span><span class="chev"><svg><use href="#i-chev"/></svg></span></a>' +
      '</div>' +
      '<div class="section-label">关于</div>' +
      '<div class="list">' +
      '<div class="list-row"><span class="k">应用</span><span class="v">F50 Console 0.1.0</span></div>' +
      '<div class="list-row"><span class="k">固件</span><span class="v">F50ProV1.0.0B28</span></div>' +
      '</div>' +
      '<div class="section-label">推送通知</div><div id="pushBox"></div>' +
      '<button class="btn ghost" id="setRefresh">重新读取设备数据</button>' +
      '<button class="btn ghost" id="setUpdate">强制更新网页</button><p class="hero-s">仅更新网页文件，保留登录、自定义功能和测速设置。</p>' +
      '<button class="btn danger" id="setReboot">重启设备</button>');
    $('#settingsOnline').onchange = function () {
      var el = this, old = state.switches.online;
      try { localStorage.setItem('f50-online-notify', el.checked ? 'on' : 'off'); state.switches.online = el.checked; toast('上线通知' + (el.checked ? ' 已开启' : ' 已关闭')); }
      catch (e) { el.checked = old; toast('设置无法保存'); }
    };
    $('#settingsDiag').onclick = openDiag;
    $('#settingsFlowCarrier').onclick = function () { openCarrierSettingsFromServer(); };
    $$('[data-feature]').forEach(function(el){el.onchange=function(){try{localStorage.setItem('f50-visible-v2-'+el.dataset.feature,el.checked?'on':'off');applyFeatures();}catch(e){toast('设置无法保存');}};});
    $('#setUpdate').onclick=function(){location.assign('update.html?ts='+Date.now()+'&hash='+encodeURIComponent(location.hash));};
    renderPushBox();
    $('#setRefresh').addEventListener('click', function () {
      loadData().then(function (ok) { toast(ok ? '已读取真实数据' : '后端未连接，仍为演示数据'); });
    });
    $('#setReboot').addEventListener('click', function () {
      if (confirm('确认重启 F50 Pro？')) toast('重启指令需连接后端');
    });
  }

  /* ---------- 卡片入口 ---------- */
  $('#esimCard').addEventListener('click', openEsim);
  $('#simCard').addEventListener('click', openSim);
  $('#flowCard').addEventListener('click', openFlow);

  $('#cellsCard').addEventListener('click', openCells);
  applyFeatures();
  $('#netmodeCard').addEventListener('click', openNetMode);
  $('#diagCard').addEventListener('click', openDiag);
  $('#secCard').addEventListener('click', function () {
    openSheet('安全防护', '<div class="hero"><div class="hero-ico green"><svg><use href="#i-shield"/></svg></div>' +
      '<div><div class="hero-t">安全防护中</div><div class="hero-s">WPA2-PSK 加密 · 防火墙已启用</div></div></div>' +
      '<div class="list">' +
      '<div class="list-row"><span class="k">Wi-Fi 加密</span><span class="v">WPA2-PSK</span></div>' +
      '<div class="list-row"><span class="k">管理后台</span><span class="v">仅局域网</span></div>' +
      '<div class="list-row"><span class="k">访问控制</span><span class="v">密码保护</span></div>' +
      '</div>');
  });
  $('#clientsCard').addEventListener('click', openClients);
  $('#smsCard').addEventListener('click', openSms);
  $('#phoneCard').addEventListener('click', openPhone);
  $('#storageCard').addEventListener('click', openStorage);
  $('#upgradeCard').addEventListener('click', function () { toast('系统版本 ' + (state.version || 'F50Pro')); });
  $('#rebootCard').addEventListener('click', function () { if (confirm('确认重启设备？')) toast('重启指令需连接后端'); });
  $('#guideCard').addEventListener('click', openGuide);
  $('#dsCard').addEventListener('click', openChat);
  $('#gameCard').addEventListener('click', openUU);
  $('#nfcCard').addEventListener('click', function () {
    openSheet('NFC 一碰连', '<div class="hero"><div class="hero-ico blue"><svg><use href="#i-nfc"/></svg></div>' +
      '<div><div class="hero-t">碰一碰连接 Wi-Fi</div><div class="hero-s">手机贴近机身 NFC 区域即可自动连接</div></div></div>' +
      '<div class="list">' +
      '<div class="list-row"><span class="k">Wi-Fi 名称</span><span class="v">' + esc(state.ssid) + '</span></div>' +
      '<div class="list-row"><span class="k">密码</span><span class="v mono">' + esc(state.pass) + '</span></div>' +
      '</div><button class="btn" id="copyPw">复制密码</button>');
    $('#copyPw').addEventListener('click', function () {
      if (navigator.clipboard) navigator.clipboard.writeText(state.pass).then(function () { toast('已复制'); }).catch(function () { toast(state.pass); });
      else toast(state.pass);
    });
  });

  /* ---------------- 推送 ---------------- */
  function urlBase64ToUint8Array(base64String) {
    var padding = '='.repeat((4 - base64String.length % 4) % 4);
    var base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    var raw = atob(base64);
    var arr = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
    return arr;
  }

  function initPush() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('sw.js', {updateViaCache:'none'}).catch(function () {});
  }

  /* ---------- 推送（短信 / 来电 / 未接来电） ---------- */
  var PUSH_KINDS = [['sms', '新短信'], ['call', '来电响铃'], ['missed', '未接来电']];
  function pushEnv() {
    var ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    var standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    var supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    return { ios: ios, standalone: standalone, supported: supported, secure: window.isSecureContext, local: localAccess };
  }
  function pushSub() {
    return navigator.serviceWorker.ready.then(function (reg) { return reg.pushManager.getSubscription(); });
  }
  function pushApi(path, body) { return call(path, body); }
  function renderPushBox() {
    var box = $('#pushBox');
    if (!box) return;
    var env = pushEnv();
    var hint = '';
    if (env.local || !env.secure) hint = '局域网直连是 http，浏览器不允许推送。请通过 HTTPS 云端域名打开（配置 window.F50_CLOUD_URL）并添加到主屏幕。';
    else if (env.ios && !env.standalone) hint = 'iPhone 需要先添加到主屏幕：Safari 底部「分享」→「添加到主屏幕」，然后从桌面图标打开本页再开启推送（iOS 16.4+）。';
    else if (!env.supported) hint = '当前浏览器不支持网页推送。';
    if (hint) { box.innerHTML = '<p class="hero-s">' + esc(hint) + '</p>'; return; }
    if (Notification.permission === 'denied') { box.innerHTML = '<p class="hero-s">通知权限已被拒绝。请到系统设置 → 通知 → F50 Pro 里允许通知后再回来。</p>'; return; }
    box.innerHTML = '<p class="hero-s">读取推送状态…</p>';
    pushSub().then(function (sub) {
      if (!sub) return null;
      return pushApi('/api/push/status', { endpoint: sub.endpoint }).then(function (st) { st.sub = sub; return st; });
    }).then(function (st) {
      if (!$('#pushBox')) return;
      if (!st || !st.subscribed) {
        box.innerHTML = '<p class="hero-s">开启后，新短信、来电和未接来电会推送到这台设备，锁屏也能收到。</p><button class="btn" id="pushOn">开启推送</button>';
        $('#pushOn').onclick = enablePush;
        return;
      }
      var html = '<div class="list">';
      PUSH_KINDS.forEach(function (k) {
        html += '<label class="list-row"><span class="k">' + k[1] + '</span><input type="checkbox" data-push="' + k[0] + '"' + (st.prefs[k[0]] ? ' checked' : '') + '></label>';
      });
      html += '<div class="list-row"><span class="k">设备事件通道</span><span class="v">' + (st.bridgeOk ? '在线' : '暂未连通') + '</span></div></div>' +
        '<div class="btn-row"><button class="btn ghost" id="pushTest">发送测试</button><button class="btn ghost" id="pushOff">关闭推送</button></div>' +
        '<p class="hero-s">来电推送约有 2–5 秒延迟，只是提醒，网页无法接听。</p>';
      box.innerHTML = html;
      $$('#pushBox [data-push]').forEach(function (el) {
        el.onchange = function () {
          var prefs = {};
          $$('#pushBox [data-push]').forEach(function (x) { prefs[x.dataset.push] = x.checked; });
          pushApi('/api/push/prefs', { endpoint: st.sub.endpoint, prefs: prefs }).then(function () { toast('已保存'); }).catch(function (e) { el.checked = !el.checked; toast(e.message); });
        };
      });
      $('#pushTest').onclick = function () {
        pushApi('/api/push/test', { endpoint: st.sub.endpoint }).then(function () { toast('测试推送已发出'); }).catch(function (e) { toast(e.message); });
      };
      $('#pushOff').onclick = function () {
        pushApi('/api/push/unsubscribe', { endpoint: st.sub.endpoint }).catch(function () {}).then(function () { return st.sub.unsubscribe(); })
          .then(function () { toast('推送已关闭'); renderPushBox(); });
      };
    }).catch(function (e) { if ($('#pushBox')) box.innerHTML = '<p class="hero-s">读取失败：' + esc(e.message) + '</p><button class="btn ghost" id="pushOn">重新开启推送</button>'; if ($('#pushOn')) $('#pushOn').onclick = enablePush; });
  }

  function enablePush() {
    var env = pushEnv();
    if (env.local || !env.secure || !env.supported || (env.ios && !env.standalone)) { renderPushBox(); return; }
    var btn = $('#pushOn'); if (btn) { btn.disabled = true; btn.textContent = '开启中…'; }
    // iOS 要求 requestPermission 直接在点击里调用，所以先请求权限再取公钥。
    Notification.requestPermission().then(function (perm) {
      if (perm !== 'granted') throw new Error('没有获得通知权限');
      return apiGet('/api/push/key');
    }).then(function (k) {
      if (!k.key) throw new Error('服务端未就绪');
      return navigator.serviceWorker.ready.then(function (reg) {
        return reg.pushManager.getSubscription().then(function (old) {
          return old || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(k.key) });
        });
      });
    }).then(function (sub) {
      return pushApi('/api/push/subscribe', { subscription: sub.toJSON(), prefs: { sms: true, call: true, missed: true } });
    }).then(function () {
      toast('推送已开启');
      renderPushBox();
    }).catch(function (e) {
      toast('开启失败：' + (e.message || e));
      renderPushBox();
    });
  }
  // 点通知时，已打开的页面直接跳到对应页面
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', function (e) {
    var h = e.data && e.data.type === 'open' && e.data.hash;
    if (h === 'sms') openSms(); else if (h === 'phone') openPhone();
  });

  /* ---------------- 启动 ---------------- */
  function loadData() {
    return call('/api/status')
      .then(function (d) { hydrate(d); syncDeviceSwitches(); return refreshClientsCard().then(function () { return true; }); })
      .catch(function () { return false; });
  }

  renderWifi();
  renderSwitches();
  syncDeviceSwitches();
  initPush();
  function checkWebVersion() {
    if(!window.APP_BUILD)return;
    fetch('version.json?_='+Date.now(),{cache:'no-store',credentials:'same-origin'}).then(function(r){if(!r.ok)throw Error('version');return r.json();}).then(function(d){
      if(d.build&&d.build!==window.APP_BUILD){
        var key='f50-version-reload';try{if(sessionStorage.getItem(key)===d.build)return;sessionStorage.setItem(key,d.build);}catch(e){}
        var u=new URL(location.href);u.searchParams.set('_update',Date.now());location.replace(u.href);
      }
    }).catch(function(){});
  }
  window.addEventListener('pageshow',checkWebVersion);
  checkWebVersion();
  var startHash = (location.hash || '').slice(1);
  if (startHash && ['wifi', 'net', 'dev'].indexOf(startHash) >= 0) setTab(startHash, true);
  loadData();
  setInterval(function () { if (!document.hidden) refreshClientsCard(); }, 30000);
  setTimeout(refreshSmsBadge, 3000);
  setTimeout(loadSimMini, 1200);
  refreshFlowCard();
  setTimeout(refreshNetmodeText, 2600);
  if (startHash === 'esim') setTimeout(openEsim, 120);
  if (startHash === 'sms') setTimeout(openSms, 120);
  if (startHash === 'phone') setTimeout(openPhone, 120);
  if (startHash === 'sim') setTimeout(openSim, 150);
  if (startHash === 'storage') setTimeout(openStorage, 150);
  if (startHash === 'clients') setTimeout(openClients, 150);
  if (startHash === 'guide') setTimeout(openGuide, 150);
  if (startHash === 'term') setTimeout(openTerm, 120);

})();
