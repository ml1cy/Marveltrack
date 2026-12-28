// Which kind of device and browser the app is running on, from the user agent (plus the bits of
// `navigator` that the user agent gets wrong). Pure, so it can be tested; the SPA calls it once at
// start-up and puts the answer on <html> as data attributes for CSS (see src/client/platform.ts).

export type Os = "ios" | "android" | "mac" | "windows" | "chromeos" | "linux" | "other";
export type DeviceKind = "phone" | "tablet" | "desktop";
export type Browser = "safari" | "chrome" | "edge" | "firefox" | "samsung" | "other";

/** The look the app takes: iOS conventions, Android (Material) conventions, or desktop. */
export type Shell = "ios" | "android" | "desktop";

export type Platform = {
	os: Os;
	device: DeviceKind;
	browser: Browser;
	shell: Shell;
	// Opened from the home screen (installed app), not a browser tab.
	standalone: boolean;
	touch: boolean;
};

export type PlatformInput = {
	userAgent: string;
	// navigator.maxTouchPoints: iPads ask for desktop sites and report a Mac user agent.
	maxTouchPoints: number;
	standalone: boolean;
	// navigator.userAgentData (Chromium only), when present.
	uaData?: { platform?: string; mobile?: boolean } | null;
};

function osOf(ua: string, touchPoints: number, hint: string): Os {
	if (/iPhone|iPod|iPad/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1)) {
		return "ios";
	}
	if (/Android/.test(ua) || hint === "android") {
		return "android";
	}
	if (/CrOS/.test(ua) || hint === "chrome os") {
		return "chromeos";
	}
	if (/Windows/.test(ua) || hint === "windows") {
		return "windows";
	}
	if (/Macintosh|Mac OS X/.test(ua) || hint === "macos") {
		return "mac";
	}
	if (/Linux|X11/.test(ua) || hint === "linux") {
		return "linux";
	}
	return "other";
}

function browserOf(ua: string, os: Os): Browser {
	if (os === "ios") {
		// Every iOS browser is Safari's engine; they only rename themselves.
		if (/CriOS/.test(ua)) {
			return "chrome";
		}
		if (/FxiOS/.test(ua)) {
			return "firefox";
		}
		if (/EdgiOS/.test(ua)) {
			return "edge";
		}
		return "safari";
	}
	if (/SamsungBrowser/.test(ua)) {
		return "samsung";
	}
	if (/Edg(A|e)?\//.test(ua)) {
		return "edge";
	}
	if (/Firefox\//.test(ua)) {
		return "firefox";
	}
	if (/Chrome\/|Chromium\//.test(ua)) {
		return "chrome";
	}
	if (/Safari\//.test(ua)) {
		return "safari";
	}
	return "other";
}

export function detectPlatform(input: PlatformInput): Platform {
	const ua = input.userAgent;
	const hint = (input.uaData?.platform ?? "").toLowerCase();
	const os = osOf(ua, input.maxTouchPoints, hint);
	let device: DeviceKind = "desktop";
	if (os === "ios") {
		device = /iPhone|iPod/.test(ua) ? "phone" : "tablet";
	} else if (os === "android") {
		// Android tablets leave "Mobile" out of the user agent.
		device = input.uaData?.mobile === true || /Mobile/.test(ua) ? "phone" : "tablet";
	} else if (input.uaData?.mobile === true) {
		device = "phone";
	}
	const shell: Shell = os === "ios" ? "ios" : os === "android" ? "android" : "desktop";
	return {
		os,
		device,
		browser: browserOf(ua, os),
		shell,
		standalone: input.standalone,
		touch: input.maxTouchPoints > 0 || device !== "desktop",
	};
}
