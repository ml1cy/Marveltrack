// Where every page lives in the app's five sections (the phone tab bar and the desktop sidebar), and
// where its back button goes. Pure functions of the path (shared so tests can reach them).

export const SECTIONS = ["home", "browse", "crew", "chat", "you"] as const;
export type Section = (typeof SECTIONS)[number];

export const SECTION_ROOT: Record<Section, string> = {
	home: "/",
	browse: "/catalog",
	crew: "/crew",
	chat: "/chat",
	you: "/me",
};

export const SECTION_LABEL: Record<Section, string> = {
	home: "Home",
	browse: "Browse",
	crew: "Crew",
	chat: "Chat",
	you: "You",
};

/** The signed-in member's names in URLs (username, or id for a profile without one). */
export type MeRef = { username: string | null; id: number } | null;

const segments = (pathname: string) => pathname.split("/").filter(Boolean);

const isMe = (ref: string | undefined, me: MeRef) =>
	ref !== undefined && me !== null && (ref === me.username || ref === String(me.id));

export function sectionFor(pathname: string, me: MeRef): Section {
	const [first, second, third] = segments(pathname);
	switch (first) {
		case undefined:
		case "catch-up":
			return "home";
		case "catalog":
		case "t":
			return "browse";
		case "chat":
			return "chat";
		case "me":
		case "account":
		case "friends":
		case "admin":
		case "pranks":
			return "you";
		case "groups":
			// The list of your groups is yours; one group's page belongs with the crew.
			return second === undefined ? "you" : "crew";
		case "u":
			return isMe(second, me) ? "you" : "crew";
		case "tiers":
			if (second === undefined || isMe(second, me)) {
				return "you";
			}
			return "crew";
		case "lists":
			return second !== undefined && second !== "polls" && second !== "pick" && isMe(second, me)
				? "you"
				: "crew";
		case "review":
			return third !== undefined && isMe(third, me) ? "you" : "crew";
		default:
			return "crew";
	}
}

export type Parent = { to: string; label: string };

const root = (section: Section): Parent => ({
	to: SECTION_ROOT[section],
	label: SECTION_LABEL[section],
});

/**
 * Where a page's back button goes when there's no earlier page in this visit (opened from a
 * notification or a shared link). Section roots, and the tabs inside chat, have none.
 */
export function parentFor(pathname: string, me: MeRef): Parent | null {
	const parts = segments(pathname);
	const [first, second] = parts;
	if (pathname === "/" || ["/catalog", "/crew", "/me"].includes(pathname)) {
		return null;
	}
	switch (first) {
		case "chat":
			if (second === "messages" && parts.length > 2) {
				return { to: "/chat/messages", label: "Messages" };
			}
			if (second === "t") {
				return { to: "/chat/threads", label: "Discussions" };
			}
			return null;
		case "t":
			return root("browse");
		case "catch-up":
			return root("home");
		case "quiz":
			return second === undefined ? root("crew") : { to: "/quiz", label: "Quiz" };
		case "groups":
			return second === undefined ? root("you") : { to: "/groups", label: "Groups" };
		case "admin":
		case "pranks":
			return root("you");
		default:
			return root(sectionFor(pathname, me));
	}
}
