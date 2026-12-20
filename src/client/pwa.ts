/// <reference types="vite/client" />
// Installable app support: registers the service worker and keeps the browser's install prompt
// (Chrome/Edge/Android) so an "Install" button can show it later.
import { useEffect, useState } from "react";

type InstallPromptEvent = Event & {
	prompt: () => Promise<void>;
	userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

let deferred: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => {
	for (const l of listeners) {
		l();
	}
};

function isInstallPrompt(e: Event): e is InstallPromptEvent {
	return "prompt" in e && typeof e.prompt === "function";
}

export function startPwa() {
	window.addEventListener("beforeinstallprompt", (e) => {
		if (isInstallPrompt(e)) {
			e.preventDefault();
			deferred = e;
			notify();
		}
	});
	window.addEventListener("appinstalled", () => {
		deferred = null;
		notify();
	});
	// Not in dev: Vite serves unbundled modules the worker shouldn't cache.
	if (import.meta.env.PROD && "serviceWorker" in navigator) {
		window.addEventListener("load", () => {
			navigator.serviceWorker.register("/sw.js").catch(() => {
				// Offline support is a bonus; the app works without it.
			});
		});
	}
}

export const isStandalone = () =>
	window.matchMedia("(display-mode: standalone)").matches ||
	("standalone" in navigator && navigator.standalone === true);

export const isIos = () =>
	/iphone|ipad|ipod/i.test(navigator.userAgent) ||
	// iPadOS reports itself as a Mac with touch.
	(navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);

export type InstallState = "installed" | "prompt" | "ios" | "unavailable";

/** How this device can install the app right now, and a function to show the prompt. */
export function useInstall(): { state: InstallState; install: () => Promise<void> } {
	const [, rerender] = useState(0);
	useEffect(() => {
		const l = () => rerender((n) => n + 1);
		listeners.add(l);
		return () => {
			listeners.delete(l);
		};
	}, []);
	const state: InstallState = isStandalone()
		? "installed"
		: deferred
			? "prompt"
			: isIos()
				? "ios"
				: "unavailable";
	async function install() {
		if (!deferred) {
			return;
		}
		const event = deferred;
		await event.prompt();
		await event.userChoice;
		deferred = null;
		notify();
	}
	return { state, install };
}

/** Tracks whether the browser thinks it's online. */
export function useOnline(): boolean {
	const [online, setOnline] = useState(() => navigator.onLine);
	useEffect(() => {
		const on = () => setOnline(true);
		const off = () => setOnline(false);
		window.addEventListener("online", on);
		window.addEventListener("offline", off);
		return () => {
			window.removeEventListener("online", on);
			window.removeEventListener("offline", off);
		};
	}, []);
	return online;
}
