// AL-Swati phone notifications (web push). Shows each notification the server sends, sets the number on the app icon,
// and when a notification is tapped opens the app on the approval it names (first and open in Approvals), or brings the open app forward.
// It caches nothing: the app always loads fresh from the web.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data ? e.data.text() : "" }; }
  const base = self.registration.scope;
  const jobs = [self.registration.showNotification(d.title || "AL-Swati", {
    body: d.body || "",
    icon: base + "icon-192.png",
    badge: base + "icon-192.png",
    tag: d.tag || "al-swati",
    data: { url: d.url || base, go: d.go || "", id: d.id || (String(d.tag || "").indexOf("inbox-") === 0 ? String(d.tag).slice(6) : "") },
  })];
  if (typeof d.count === "number" && self.navigator && self.navigator.setAppBadge) jobs.push((d.count ? self.navigator.setAppBadge(d.count) : self.navigator.clearAppBadge()).catch(() => {}));
  e.waitUntil(Promise.all(jobs));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const data = e.notification.data || {}, base = self.registration.scope;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) {
      if (c.url.indexOf(base) === 0 && "focus" in c) { if (data.go) c.postMessage({ go: data.go, id: data.id || "" }); return c.focus(); }
    }
    return self.clients.openWindow(data.id ? base + "?go=" + (data.go || "inbox") + "&id=" + encodeURIComponent(data.id) : data.url || base);
  }));
});
