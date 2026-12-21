/* F50 Pro 控制台 Service Worker */
var OFFLINE_CACHE = 'f50-offline-v1';
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(OFFLINE_CACHE).then(function (cache) {
    return cache.add(new Request('offline.html', {cache:'reload'}));
  }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });

self.addEventListener('push', function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : '' }; }
  var call = d.kind === 'call';
  e.waitUntil(self.registration.showNotification(d.title || 'F50 Pro', {
    body: d.body || '',
    tag: d.tag || 'f50',
    renotify: true,
    requireInteraction: call,
    vibrate: call ? [400, 200, 400, 200, 400] : [200],
    icon: 'icon-192.png',
    badge: 'icon-192.png',
    timestamp: d.at || Date.now(),
    data: { url: d.url || './#sms' }
  }));
});

self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var target = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (cs) {
    for (var i = 0; i < cs.length; i++) {
      if ('focus' in cs[i]) {
        cs[i].postMessage({ type: 'open', hash: new URL(target).hash.slice(1) });
        return cs[i].focus();
      }
    }
    if (self.clients.openWindow) return self.clients.openWindow(target);
  }));
});

// Cache only a neutral offline launcher, never credentials or device data.
self.addEventListener('fetch', function(e) {
  var u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== self.location.origin) return;
  if (e.request.mode === 'navigate') {
    e.respondWith((async function () {
      var controller = new AbortController();
      var timer = setTimeout(function () { controller.abort(); }, 5000);
      try {
        var response = await fetch(e.request, {cache:'no-store', signal:controller.signal});
        if (response.status >= 500) throw new Error('cloud unavailable');
        return response;
      } catch (err) {
        return (await caches.match('offline.html', {cacheName:OFFLINE_CACHE})) || Response.error();
      } finally { clearTimeout(timer); }
    })());
  } else if (/\.(?:js|css|html|json)$/.test(u.pathname)) {
    e.respondWith(fetch(e.request,{cache:'no-store'}));
  }
});
