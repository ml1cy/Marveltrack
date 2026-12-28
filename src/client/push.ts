// Push notifications on this device: whether they can work here, and turning them on and off.
// The service worker (public/sw.js) shows them; the server keeps one row per device.
import type { PushDevice } from "../shared/api.ts";
import { api } from "./api.ts";
import { isIos, isStandalone } from "./platform.ts";

export type PushSupport =
	| "ok"
	// iPhones and iPads only get notifications in the installed app.
	| "ios-install"
	// The service worker only registers in production builds.
	| "no-worker"
	| "unsupported";

export function pushSupport(): PushSupport {
	if (isIos() && !isStandalone()) {
		return "ios-install";
	}
	if (
		!("serviceWorker" in navigator) ||
		!("PushManager" in window) ||
		!("Notification" in window)
	) {
		return "unsupported";
	}
	if (!import.meta.env.PROD) {
		return "no-worker";
	}
	return "ok";
}

export const permission = (): NotificationPermission =>
	"Notification" in window ? Notification.permission : "denied";

async function registration(): Promise<ServiceWorkerRegistration | null> {
	if (!("serviceWorker" in navigator)) {
		return null;
	}
	const existing = await navigator.serviceWorker.getRegistration();
	if (existing) {
		return existing;
	}
	// Not registered yet (the page just loaded). `ready` never settles if no worker registers, so
	// don't wait forever.
	const timeout = new Promise<null>((resolve) => {
		setTimeout(() => resolve(null), 4000);
	});
	return Promise.race([navigator.serviceWorker.ready, timeout]);
}

/** This device's subscription, if it has one. */
export async function currentSubscription(): Promise<PushSubscription | null> {
	const reg = await registration();
	return reg ? reg.pushManager.getSubscription() : null;
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
	const raw = atob(base64url.replaceAll("-", "+").replaceAll("_", "/"));
	const out = new Uint8Array(raw.length);
	for (let i = 0; i < raw.length; i++) {
		out[i] = raw.charCodeAt(i);
	}
	return out;
}

const sameKey = (sub: PushSubscription, key: Uint8Array) => {
	const current = sub.options.applicationServerKey;
	if (!current) {
		return false;
	}
	const a = new Uint8Array(current);
	return a.length === key.length && a.every((b, i) => b === key[i]);
};

async function save(sub: PushSubscription): Promise<PushDevice> {
	const json = sub.toJSON();
	const { device } = await api<{ device: PushDevice }>("POST", "/push/subscriptions", {
		endpoint: json.endpoint,
		keys: json.keys,
	});
	return device;
}

/**
 * Asks for permission (the browser's own prompt, so call this from a tap) and subscribes this
 * device. Resolves to the permission the person chose.
 */
export async function turnOn(publicKey: string): Promise<NotificationPermission> {
	const choice = await Notification.requestPermission();
	if (choice !== "granted") {
		return choice;
	}
	const reg = await registration();
	if (!reg) {
		throw new Error("The app's background worker isn't running. Reload the page and try again.");
	}
	const key = keyBytes(publicKey);
	let sub = await reg.pushManager.getSubscription();
	if (sub && !sameKey(sub, key)) {
		// Subscribed under an old server key: start over.
		await sub.unsubscribe();
		sub = null;
	}
	sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
	await save(sub);
	return choice;
}

/** Turns this device off: forgotten by the server, then unsubscribed in the browser. */
export async function turnOff(): Promise<void> {
	const sub = await currentSubscription();
	if (!sub) {
		return;
	}
	await api("POST", "/push/subscriptions/remove", { endpoint: sub.endpoint }).catch(
		() => undefined,
	);
	await sub.unsubscribe();
}

const SYNCED = "mt.push.synced";

/**
 * Re-sends this device's subscription now and then, so the server still has it if it was dropped
 * (or someone else used the account on this browser in between). At most once a day.
 */
export async function syncSubscription(): Promise<void> {
	if (pushSupport() !== "ok" || permission() !== "granted") {
		return;
	}
	const last = Number(localStorage.getItem(SYNCED)) || 0;
	if (Date.now() - last < 86_400_000) {
		return;
	}
	const sub = await currentSubscription();
	if (sub) {
		await save(sub);
		localStorage.setItem(SYNCED, String(Date.now()));
	}
}

/** Before signing out: this device stops getting the member's notifications. Never hangs. */
export async function forgetDevice(): Promise<void> {
	localStorage.removeItem(SYNCED);
	if (pushSupport() !== "ok" || permission() !== "granted") {
		return;
	}
	const timeout = new Promise<void>((resolve) => {
		setTimeout(resolve, 3000);
	});
	await Promise.race([turnOff().catch(() => undefined), timeout]);
}
