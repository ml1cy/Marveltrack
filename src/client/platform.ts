// The device this is running on (see src/shared/platform.ts), worked out once at start-up and put on
// <html> as data attributes so CSS can follow each platform's conventions:
//   data-shell="ios|android|desktop", data-os, data-device, data-browser, data-standalone, data-touch.
// Tailwind variants `ios:`, `android:`, `desktop:`, `standalone:` and `touch:` read them (styles.css).
import { detectPlatform } from "../shared/platform.ts";
import type { Platform } from "../shared/platform.ts";

const standaloneQuery = () => window.matchMedia("(display-mode: standalone)");

function installed(): boolean {
	return standaloneQuery().matches || ("standalone" in navigator && navigator.standalone === true);
}

function uaData(): { platform?: string; mobile?: boolean } | null {
	if (!("userAgentData" in navigator)) {
		return null;
	}
	const data: unknown = navigator.userAgentData;
	if (typeof data !== "object" || data === null) {
		return null;
	}
	const platform =
		"platform" in data && typeof data.platform === "string" ? data.platform : undefined;
	const mobile = "mobile" in data && typeof data.mobile === "boolean" ? data.mobile : undefined;
	return { platform, mobile };
}

export const platform: Platform = detectPlatform({
	userAgent: navigator.userAgent,
	maxTouchPoints: navigator.maxTouchPoints,
	standalone: installed(),
	uaData: uaData(),
});

function write() {
	const html = document.documentElement;
	html.dataset.shell = platform.shell;
	html.dataset.os = platform.os;
	html.dataset.device = platform.device;
	html.dataset.browser = platform.browser;
	html.toggleAttribute("data-touch", platform.touch);
	html.toggleAttribute("data-standalone", platform.standalone);
}

/** Put the platform on <html> (call before the first render), and keep "installed" up to date. */
export function applyPlatform() {
	write();
	standaloneQuery().addEventListener("change", () => {
		platform.standalone = installed();
		write();
	});
}

export const isIos = () => platform.os === "ios";
export const isStandalone = () => platform.standalone;

/**
 * A short buzz to confirm something saved. Android only: iPhones have no web vibration, and a desktop
 * has nothing to buzz.
 */
export function haptic() {
	if (platform.os === "android" && "vibrate" in navigator) {
		navigator.vibrate(12);
	}
}
