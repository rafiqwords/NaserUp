javascript
/* =====================================================================
 * NaserUp Service Worker (sw.js)
 * الموقع المطلوب داخل المستودع: www/sw.js
 * الرابط النهائي: https://rafiqwords.github.io/NaserUp/www/sw.js
 * الميزات:
 * 1) إشعارات الخلفية عبر Firebase Cloud Messaging (FCM v10.12.2)
 *    + استقبال احتياطي لأحداث Web Push القياسية
 * 2) فتح/تركيز نافذة المحادثة الصحيحة عند الضغط على الإشعار
 * 3) تخزين مؤقت خفيف وآمن (Network-First للصفحة حتى تصلك التحديثات فوراً)
 * ===================================================================== */

"use strict";

const CACHE_NAME = "naserup-shell-v1";
const APP_URL = "./";
const DEFAULT_ICON = "./icon-192.png?v=2";
const DEFAULT_BADGE = "./favicon.png?v=2";

// ملفات الواجهة الثابتة فقط (لا نُخزّن بيانات Firebase أو Cloudinary أبداً)
const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./manifest.json?v=2",
  "./favicon.png?v=2",
  "./icon-192.png?v=2",
  "./apple-touch-icon.png?v=2"
];

// إعدادات مشروع NaserUp في Firebase (متطابقة مع index.html)
const FIREBASE_CONFIG = {
  apiKey: "AIzaSyBivI1vufXt34Ddn1RMt_ZCdZhyF-D_vUM",
  authDomain: "naserup.firebaseapp.com",
  projectId: "naserup",
  messagingSenderId: "1027126641047",
  appId: "1:1027126641047:web:5682ebe36f4dcf66b144d2"
};

/* ---------------- 1) دورة حياة الـ Service Worker ---------------- */

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      // allSettled يمنع فشل التثبيت لو غاب ملف واحد من الأيقونات
      Promise.allSettled(
        SHELL_ASSETS.map((url) =>
          cache.add(new Request(url, { cache: "reload" }))
        )
      )
    )
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

/* ---------------- 2) التخزين المؤقت الآمن (PWA) ---------------- */

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  // لا نعترض طلبات خارجية (Firebase / Cloudinary / Fonts) أو ملف sw.js نفسه
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith("/sw.js")) return;

  // الصفحة الرئيسية: الشبكة أولاً لضمان وصول التحديثات الجديدة فوراً
  if (
    req.mode === "navigate" ||
    req.headers.get("accept")?.includes("text/html") ||
    url.pathname.endsWith(".html")
  ) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() =>
          caches.match(req).then((hit) => hit || caches.match("./index.html") || caches.match("./"))
        )
    );
    return;
  }

  // الملفات الثابتة المحلية (أيقونات و manifest): من الذاكرة مع تحديث صامت بالخلفية
  event.respondWith(
    caches.match(req).then((cached) => {
      const networkFetch = fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});

/* ---------------- 3) Firebase Cloud Messaging (FCM) ---------------- */

let fcmReady = false;

try {
  importScripts("https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js");
  importScripts("https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js");

  if (typeof firebase !== "undefined" && firebase.initializeApp && firebase.messaging) {
    if (!firebase.apps.length) {
      firebase.initializeApp(FIREBASE_CONFIG);
    }
    const messaging = firebase.messaging();
    fcmReady = true;

    messaging.onBackgroundMessage((payload) => {
      // إذا احتوى payload على notification يعرضها متصفحك تلقائياً عبر FCM، فلا نكررها
      if (payload && payload.notification) return;

      const data = (payload && payload.data) || {};
      const title = data.title || "رسالة جديدة في NaserUp";
      const body = data.body || "لديك رسالة جديدة";
      const peerId = data.peerId || data.senderId || "";
      const tag = data.tag || (peerId ? `naserup-${peerId}` : "naserup-msg");

      const options = {
        body,
        icon: data.icon || DEFAULT_ICON,
        badge: data.badge || DEFAULT_BADGE,
        dir: "rtl",
        lang: "ar",
        tag,
        renotify: true,
        vibrate: [120, 60, 120],
        data: {
          url: data.url || APP_URL,
          peerId
        }
      };

      return self.registration.showNotification(title, options);
    });
  }
} catch (_err) {
  // إذا كان الاتصال مقطوعاً أثناء أول تثبيت أو لم يتوفر سكربت FCM يستمر الـ SW بالعمل بأمان
  fcmReady = false;
}

/* ---------------- 4) استقبال Web Push احتياطي ---------------- */

self.addEventListener("push", (event) => {
  // إذا كان FCM فعّالاً فهو يتكفل بعرض إشعارات FCM دون تكرار
  if (fcmReady) return;
  if (!event.data) return;

  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = { title: "NaserUp", body: event.data.text() };
  }

  const notif = payload.notification || {};
  const data = payload.data || {};
  const title = notif.title || data.title || payload.title || "رسالة جديدة في NaserUp";
  const body = notif.body || data.body || payload.body || "لديك رسالة جديدة";
  const peerId = data.peerId || data.senderId || "";

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: notif.icon || data.icon || DEFAULT_ICON,
      badge: data.badge || DEFAULT_BADGE,
      dir: "rtl",
      lang: "ar",
      tag: data.tag || (peerId ? `naserup-${peerId}` : "naserup-msg"),
      renotify: true,
      vibrate: [120, 60, 120],
      data: {
        url: data.url || APP_URL,
        peerId
      }
    })
  );
});

/* ---------------- 5) فتح المحادثة عند الضغط على الإشعار ---------------- */

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const data = (event.notification && event.notification.data) || {};
  const targetUrl = data.url || APP_URL;
  const peerId = data.peerId || "";

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientsList) => {
      // البحث عن تبويب أو نافذة تطبيق NaserUp مفتوحة بالفعل
      for (const client of clientsList) {
        try {
          const clientUrl = new URL(client.url);
          if (clientUrl.origin === self.location.origin && "focus" in client) {
            if (peerId) {
              client.postMessage({ type: "OPEN_CHAT", peerId });
            }
            return client.focus();
          }
        } catch {}
      }
      // إن لم تكن مفتوحة نفتح التطبيق
      if (self.clients.openWindow) {
        const openUrl = peerId
          ? `${targetUrl}${targetUrl.includes("?") ? "&" : "?"}chat=${encodeURIComponent(peerId)}`
          : targetUrl;
        return self.clients.openWindow(openUrl);
      }
      return undefined;
    })
  );
});
