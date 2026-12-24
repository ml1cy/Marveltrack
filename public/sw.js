// Marvel Tracker service worker: makes the app installable and quick to start, and keeps the
// app shell and posters available offline. The API is never cached: watch data is always live.
const VERSION = "v5";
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
