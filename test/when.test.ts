import { describe, expect, it } from "vite-plus/test";
import { lastSeenText } from "../src/shared/when.ts";

describe("last seen", () => {
	const now = Date.UTC(2026, 11, 28, 12);
	const ago = (ms: number) => lastSeenText(now - ms, now);

	it("says how long ago someone was in the app", () => {
		expect(lastSeenText(null, now)).toBeNull();
		expect(ago(20_000)).toBe("Active just now");
		expect(ago(5 * 60_000)).toBe("Active 5m ago");
		expect(ago(3 * 3_600_000)).toBe("Active 3h ago");
		expect(ago(30 * 3_600_000)).toBe("Active yesterday");
		expect(ago(4 * 86_400_000)).toBe("Active 4 days ago");
		expect(ago(60 * 86_400_000)).toMatch(/^Active /);
	});

	it("never says someone was seen in the future", () => {
		expect(lastSeenText(now + 60_000, now)).toBe("Active just now");
	});
});
