import { describe, expect, it } from "vitest";
import { parentFor, sectionFor } from "../src/shared/nav.ts";

const me = { username: "ijaz", id: 3 };

describe("sectionFor", () => {
	it.each([
		["/", "home"],
		["/catch-up", "home"],
		["/catalog", "browse"],
		["/t/iron-man", "browse"],
		["/crew", "crew"],
		["/lists", "crew"],
		["/lists/polls", "crew"],
		["/lists/pick", "crew"],
		["/lists/lucas", "crew"],
		["/lists/ijaz", "you"],
		["/parties", "crew"],
		["/quiz/ABCDE", "crew"],
		["/leaderboards", "crew"],
		["/tiers", "you"],
		["/tiers/ijaz", "you"],
		["/tiers/group", "crew"],
		["/tiers/lucas", "crew"],
		["/activity", "crew"],
		["/review/2026", "crew"],
		["/review/2026/ijaz", "you"],
		["/chat", "chat"],
		["/chat/messages/2", "chat"],
		["/me", "you"],
		["/u/ijaz", "you"],
		["/u/3", "you"],
		["/u/lucas", "crew"],
		["/account", "you"],
		["/friends", "you"],
		["/groups", "you"],
		["/groups/4", "crew"],
		["/admin/catalog", "you"],
	])("%s is under %s", (path, section) => {
		expect(sectionFor(path, me)).toBe(section);
	});

	it("treats every profile as someone else's when signed out", () => {
		expect(sectionFor("/u/ijaz", null)).toBe("crew");
	});
});

describe("parentFor", () => {
	it("gives section roots and the chat tabs no back button", () => {
		for (const path of [
			"/",
			"/catalog",
			"/crew",
			"/chat",
			"/chat/messages",
			"/chat/threads",
			"/me",
		]) {
			expect(parentFor(path, me)).toBeNull();
		}
	});

	it("goes back to the section, or the page above", () => {
		expect(parentFor("/t/loki", me)).toEqual({ to: "/catalog", label: "Browse" });
		expect(parentFor("/parties", me)).toEqual({ to: "/crew", label: "Crew" });
		expect(parentFor("/quiz", me)).toEqual({ to: "/crew", label: "Crew" });
		expect(parentFor("/quiz/ABCDE", me)).toEqual({ to: "/quiz", label: "Quiz" });
		expect(parentFor("/tiers", me)).toEqual({ to: "/me", label: "You" });
		expect(parentFor("/groups/4", me)).toEqual({ to: "/groups", label: "Groups" });
		expect(parentFor("/chat/messages/2", me)).toEqual({ to: "/chat/messages", label: "Messages" });
		expect(parentFor("/chat/t/title:12", me)).toEqual({
			to: "/chat/threads",
			label: "Discussions",
		});
		expect(parentFor("/catch-up", me)).toEqual({ to: "/", label: "Home" });
	});
});
