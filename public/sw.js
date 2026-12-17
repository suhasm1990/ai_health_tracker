/*
 * AI Health Tracker service worker: makes the installed app open offline.
 * - Pages: network first; offline, the last good copy of that page.
 * - Health APIs (GET): network first; offline, the last response, marked with
 *   an "X-From-Offline-Cache" header so the dashboard can say the data is not live.
 * - Built assets (/_next/static, icons): cache first (they are content-hashed).
 * - Push: shows morning and bedtime reminders the user turned on in Settings; tapping one
 *   opens its full text in the in-app notifications inbox.
 * Everything is per device. Signing out or deleting data clears these caches.
 */
const VERSION = "v1";
const PAGES = `aht-pages-${VERSION}`;
const DATA = `aht-data-${VERSION}`;
const STATIC = `aht-static-${VERSION}`;
const SHELL = ["/", "/manifest.json", "/icon.svg", "/icon-192.png"];
const DATA_PATHS = ["/api/health/metrics", "/api/health/devices", "/api/goals", "/api/journal", "/api/manual", "/api/auth/status"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(PAGES)
      .then((cache) => cache.addAll(SHELL))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("aht-") && !k.endsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function networkFirst(request, cacheName, cacheKey = request) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(cacheKey, response.clone());
    return response;
  } catch (err) {
    const cached = await cache.match(cacheKey, { ignoreSearch: cacheName === PAGES });
    if (!cached) throw err;
    if (cacheName !== DATA) return cached;
    const headers = new Headers(cached.headers);
    headers.set("X-From-Offline-Cache", cached.headers.get("date") || "1");
    return new Response(cached.body, { status: cached.status, statusText: cached.statusText, headers });
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(STATIC);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    // One cached copy per page, whatever the query string (OAuth redirects add one).
    event.respondWith(networkFirst(request, PAGES, url.pathname));
  } else if (DATA_PATHS.some((p) => url.pathname === p)) {
    // Forced refreshes always go to the network, but still update the offline copy.
    const key = new URL(url);
    key.searchParams.delete("refresh");
    event.respondWith(networkFirst(request, DATA, key.toString()));
  } else if (url.pathname.startsWith("/_next/static/") || /\.(png|svg|ico|woff2?)$/.test(url.pathname)) {
    event.respondWith(cacheFirst(request));
  }
});

self.addEventListener("push", (event) => {
  let msg = {};
  try {
    msg = event.data ? event.data.json() : {};
  } catch {
    msg = { body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    self.registration.showNotification(msg.title || "AI Health Tracker", {
      body: msg.body || "",
      tag: msg.tag,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      data: { url: msg.url || "/" },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      // Reminders open their full text in the in-app inbox (/notifications?open=<id>).
      const open = windows.find((w) => w.url.startsWith(self.location.origin));
      if (!open) return self.clients.openWindow(target);
      // navigate() rejects for a window this worker doesn't control yet; open a fresh one then.
      return open
        .navigate(target)
        .then((w) => (w || open).focus())
        .catch(() => self.clients.openWindow(target));
    })
  );
});
