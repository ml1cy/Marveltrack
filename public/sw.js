// Marvel Tracker service worker: makes the app installable and quick to start, keeps the app
// shell and posters available offline, and shows push notifications. The API is never cached:
// watch data is always live.
const VERSION = "v10";
const SHELL = `shell-${VERSION}`;
const STATIC = `static-${VERSION}`;
const IMAGES = "tmdb-images-v1";
const MAX_IMAGES = 400;
const KEEP = new Set([SHELL, STATIC, IMAGES]);

self.addEventListener("install", (event) => {
	event.waitUntil(
		caches
			.open(SHELL)
			.then((cache) =>
				cache.addAll(["/", "/manifest.webmanifest", "/favicon.svg", "/icon-192.png"]),
			)
			.then(() => self.skipWaiting()),
	);
});

self.addEventListener("activate", (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) => Promise.all(keys.filter((k) => !KEEP.has(k)).map((k) => caches.delete(k))))
			.then(() => self.clients.claim()),
	);
});

async function trim(cacheName, max) {
	const cache = await caches.open(cacheName);
	const keys = await cache.keys();
	await Promise.all(keys.slice(0, Math.max(0, keys.length - max)).map((k) => cache.delete(k)));
}

/** Pages: always try the network (so deploys show up), fall back to the cached shell offline. */
async function navigate(request) {
	try {
		const response = await fetch(request);
		if (response.ok) {
			const cache = await caches.open(SHELL);
			await cache.put("/", response.clone());
		}
		return response;
	} catch {
		return (await caches.match("/")) ?? Response.error();
	}
}

/** Hashed build files and posters never change: cache first. */
async function cacheFirst(request, cacheName, max) {
	const hit = await caches.match(request);
	if (hit) {
		return hit;
	}
	const response = await fetch(request);
	if (response.ok || response.type === "opaque") {
		const cache = await caches.open(cacheName);
		await cache.put(request, response.clone());
		if (max) {
			void trim(cacheName, max);
		}
	}
	return response;
}

/** Icons and the manifest: serve what we have, refresh in the background. */
async function staleWhileRevalidate(request) {
	const cache = await caches.open(STATIC);
	const hit = await cache.match(request);
	const refresh = fetch(request)
		.then((response) => {
			if (response.ok) {
				void cache.put(request, response.clone());
			}
			return response;
		})
		.catch(() => hit ?? Response.error());
	return hit ?? refresh;
}

self.addEventListener("fetch", (event) => {
	const { request } = event;
	if (request.method !== "GET") {
		return;
	}
	const url = new URL(request.url);
	if (url.hostname === "image.tmdb.org") {
		event.respondWith(cacheFirst(request, IMAGES, MAX_IMAGES));
		return;
	}
	if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) {
		return;
	}
	if (request.mode === "navigate") {
		event.respondWith(navigate(request));
	} else if (url.pathname.startsWith("/assets/")) {
		event.respondWith(cacheFirst(request, STATIC));
	} else {
		event.respondWith(staleWhileRevalidate(request));
	}
});

// ---------- Push notifications ----------

/** "today at 8:00 PM", "Sat at 8:00 PM", or with the date when it's more than a week away. */
function formatWhen(ms) {
	const at = new Date(ms);
	const now = new Date();
	const time = at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
	const days = Math.round(
		(new Date(at.getFullYear(), at.getMonth(), at.getDate()) -
			new Date(now.getFullYear(), now.getMonth(), now.getDate())) /
			86_400_000,
	);
	if (days === 0) {
		return `today at ${time}`;
	}
	if (days === 1) {
		return `tomorrow at ${time}`;
	}
	if (days > 1 && days < 7) {
		return `${at.toLocaleDateString(undefined, { weekday: "short" })} at ${time}`;
	}
	return `${at.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })} at ${time}`;
}

const SKIP_WHEN_FOCUSED =
	/Chrome\/|Chromium\/|Edg\//.test(self.navigator.userAgent) &&
	!/iPhone|iPad|CriOS|EdgiOS/.test(self.navigator.userAgent);

/** Whether a window of the app is open, visible and focused. */
async function appInFront() {
	const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
	return windows.some((w) => w.focused && w.visibilityState === "visible");
}

self.addEventListener("push", (event) => {
	let data = {};
	try {
		data = event.data ? event.data.json() : {};
	} catch {
		// Show something anyway: browsers expect every push to show a notification.
	}
	const body =
		typeof data.when === "number"
			? String(data.body ?? "").replace("{when}", formatWhen(data.when))
			: String(data.body ?? "");
	const show = () =>
		self.registration.showNotification(data.title || "Marvel Tracker", {
			body,
			tag: data.tag,
			// A newer message in the same conversation replaces the old one and alerts again.
			renotify: Boolean(data.tag),
			icon: "/icon-192.png",
			badge: "/badge-96.png",
			data: { url: typeof data.url === "string" ? data.url : "/" },
		});
	event.waitUntil(
		appInFront().then((front) => {
			// The app already popped this up on screen. Chromium browsers allow skipping the system
			// notification while a window is focused; Safari and Firefox count that against the site,
			// so they always get one. Tests always get one.
			if (front && SKIP_WHEN_FOCUSED && data.kind !== "test") {
				return undefined;
			}
			return show();
		}),
	);
});

// Tapping a notification opens the page it's about, in the app if it's already open.
self.addEventListener("notificationclick", (event) => {
	event.notification.close();
	const url = new URL(event.notification.data?.url ?? "/", self.location.origin);
	if (url.origin !== self.location.origin) {
		return;
	}
	event.waitUntil(
		(async () => {
			const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
			for (const client of windows) {
				if (new URL(client.url).origin === self.location.origin) {
					try {
						await client.focus();
						await client.navigate(url.href);
						return;
					} catch {
						// Not ours to steer (uncontrolled): open a new window instead.
					}
				}
			}
			await self.clients.openWindow(url.href);
		})(),
	);
});

// The browser replaced this device's subscription: tell the server about the new one.
self.addEventListener("pushsubscriptionchange", (event) => {
	event.waitUntil(
		(async () => {
			try {
				const sub =
					event.newSubscription ??
					(await self.registration.pushManager.subscribe(event.oldSubscription.options));
				const json = sub.toJSON();
				await fetch("/api/push/subscriptions", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
				});
				if (event.oldSubscription && event.oldSubscription.endpoint !== json.endpoint) {
					await fetch("/api/push/subscriptions/remove", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ endpoint: event.oldSubscription.endpoint }),
					});
				}
			} catch {
				// They can turn notifications on again from their account page.
			}
		})(),
	);
});
