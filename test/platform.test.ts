import { describe, expect, it } from "vitest";
import { detectPlatform } from "../src/shared/platform.ts";

const UA = {
	iphoneSafari:
		"Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
	iphoneChrome:
		"Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
	ipadDesktopMode:
		"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15",
	pixel:
		"Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
	samsung:
		"Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36",
	androidTablet:
		"Mozilla/5.0 (Linux; Android 14; SM-X810) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
	androidFirefox: "Mozilla/5.0 (Android 15; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0",
	macChrome:
		"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
	winEdge:
		"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
	linuxFirefox: "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
	chromebook:
		"Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

const detect = (userAgent: string, maxTouchPoints = 0, standalone = false) =>
	detectPlatform({ userAgent, maxTouchPoints, standalone });

describe("detectPlatform", () => {
	it("recognises iPhones, whatever the browser calls itself", () => {
		expect(detect(UA.iphoneSafari, 5)).toEqual({
			os: "ios",
			device: "phone",
			browser: "safari",
			shell: "ios",
			standalone: false,
			touch: true,
		});
		expect(detect(UA.iphoneChrome, 5)).toMatchObject({ os: "ios", browser: "chrome" });
	});

	it("tells an iPad asking for the desktop site from a Mac by its touch screen", () => {
		expect(detect(UA.ipadDesktopMode, 5)).toMatchObject({
			os: "ios",
			device: "tablet",
			shell: "ios",
		});
		expect(detect(UA.ipadDesktopMode, 0)).toMatchObject({
			os: "mac",
			device: "desktop",
			browser: "safari",
			shell: "desktop",
			touch: false,
		});
	});

	it("recognises Android phones, tablets and browsers", () => {
		expect(detect(UA.pixel, 5)).toMatchObject({
			os: "android",
			device: "phone",
			browser: "chrome",
			shell: "android",
		});
		expect(detect(UA.samsung, 5)).toMatchObject({ browser: "samsung", device: "phone" });
		expect(detect(UA.androidTablet, 5)).toMatchObject({ os: "android", device: "tablet" });
		expect(detect(UA.androidFirefox, 5)).toMatchObject({
			os: "android",
			device: "phone",
			browser: "firefox",
		});
	});

	it("recognises desktop systems and browsers", () => {
		expect(detect(UA.macChrome)).toMatchObject({ os: "mac", browser: "chrome", shell: "desktop" });
		expect(detect(UA.winEdge)).toMatchObject({ os: "windows", browser: "edge" });
		expect(detect(UA.linuxFirefox)).toMatchObject({ os: "linux", browser: "firefox" });
		expect(detect(UA.chromebook)).toMatchObject({ os: "chromeos", shell: "desktop" });
	});

	it("uses client hints when the user agent is reduced", () => {
		expect(
			detectPlatform({
				userAgent: UA.androidTablet,
				maxTouchPoints: 5,
				standalone: false,
				uaData: { platform: "Android", mobile: true },
			}),
		).toMatchObject({ os: "android", device: "phone" });
	});

	it("passes the installed-app flag through", () => {
		expect(detect(UA.iphoneSafari, 5, true).standalone).toBe(true);
	});
});
