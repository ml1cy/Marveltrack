import { useEffect, useRef } from "react";
import { NavLink, Outlet, ScrollRestoration, useLocation, useSearchParams } from "react-router";
import { useAuth } from "../auth.tsx";
import { ChatProvider, useChatLive } from "../chat/live.tsx";
import { syncSubscription } from "../push.ts";
import { useOnline } from "../pwa.ts";
import { GroupSwitcher, NoGroup, needsGroup } from "./groups.tsx";

const SITE = "Marvel Tracker";

function pageTitle(main: HTMLElement): string {
	const heading = main.querySelector("h1")?.textContent?.trim();
	return heading ? `${heading} · ${SITE}` : SITE;
}

/**
 * On each route change: name the tab after the page's heading (pages render it
 * once their data loads, so watch for it) and, after the first page, move focus
 * to the new content so screen readers start there instead of on the old link.
 */
function usePageChange(pathname: string) {
	const mainRef = useRef<HTMLElement>(null);
	const shownPath = useRef<string | null>(null);
	useEffect(() => {
		const main = mainRef.current;
		if (!main) {
			return;
		}
		const update = () => {
			const title = pageTitle(main);
			if (document.title !== title) {
				document.title = title;
			}
		};
		update();
		const observer = new MutationObserver(update);
		observer.observe(main, { childList: true, subtree: true, characterData: true });
		if (shownPath.current !== null && shownPath.current !== pathname) {
			main.focus({ preventScroll: true });
		}
		shownPath.current = pathname;
		return () => observer.disconnect();
	}, [pathname]);
	return mainRef;
}

export function Layout() {
	return (
		<ChatProvider>
			<Shell />
		</ChatProvider>
	);
}

/** The header's chat button, with a count of unread messages. */
function ChatButton() {
	const { unread } = useChatLive();
	const label = unread ? `Chat, ${unread} unread` : "Chat";
	return (
		<NavLink
			to="/chat"
			aria-label={label}
			title={label}
			className={({ isActive }) =>
				`relative grid size-10 place-items-center rounded-lg text-xl hover:bg-panel-2 ${isActive ? "bg-panel-2" : ""}`
			}
		>
			<span aria-hidden>💬</span>
			{unread > 0 && (
				<span
					aria-hidden
					className="absolute -top-0.5 -right-0.5 min-w-5 rounded-full bg-hero px-1 text-center text-[11px] leading-5 font-bold text-white ring-2 ring-ink"
				>
					{unread > 99 ? "99+" : unread}
				</span>
			)}
		</NavLink>
	);
}

/**
 * Notifications link to pages in a particular group (`?g=3`): switch to it if you're in it, then
 * drop the parameter. Also re-sends this device's notification subscription now and then.
 */
function useNotificationLinks() {
	const { me, groups, group, switchGroup } = useAuth();
	const [params, setParams] = useSearchParams();
	const wanted = Number(params.get("g"));
	useEffect(() => {
		if (!me || !params.has("g")) {
			return;
		}
		if (groups.some((g) => g.id === wanted) && group?.id !== wanted) {
			switchGroup(wanted);
		}
		const next = new URLSearchParams(params);
		next.delete("g");
		setParams(next, { replace: true, preventScrollReset: true });
	}, [me, groups, group, wanted, params, setParams, switchGroup]);
	useEffect(() => {
		if (me) {
			void syncSubscription().catch(() => undefined);
		}
	}, [me]);
}

function Shell() {
	const { me, group } = useAuth();
	const { pathname } = useLocation();
	useNotificationLinks();
	const online = useOnline();
	const meLink = me ? [{ to: `/u/${me.username ?? me.id}`, label: "Me", icon: me.emoji }] : [];
	const common = [
		{ to: "/", label: "Home", icon: "🏠" },
		{ to: "/catalog", label: "Catalog", icon: "🎬" },
		{ to: "/lists", label: "Lists", icon: "📋" },
		{ to: "/parties", label: "Parties", icon: "🍿" },
		{ to: "/quiz", label: "Quiz", icon: "🧠" },
	];
	// Phones get one "Ranks" tab for leaderboards and tier lists (each page links to the other).
	const links = [...common, { to: "/leaderboards", label: "Ranks", icon: "🏆" }, ...meLink];
	// Admin stays in the top nav; on phones it's reached from the Account page.
	const topLinks = [
		...common,
		{ to: "/leaderboards", label: "Leaderboards", icon: "🏆" },
		{ to: "/tiers", label: "Tiers", icon: "🏅" },
		...meLink,
		...(me?.role === "admin" ? [{ to: "/admin", label: "Admin", icon: "🛡️" }] : []),
	];
	const ranksActive = pathname.startsWith("/leaderboards") || pathname.startsWith("/tiers");
	const mainRef = usePageChange(pathname);

	return (
		<div className="mx-auto flex min-h-dvh max-w-5xl flex-col">
			<a
				href="#main"
				className="sr-only rounded-lg bg-gold px-3 py-2 font-semibold text-ink focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50"
			>
				Skip to content
			</a>
			<header className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-ink/90 px-4 py-3 backdrop-blur">
				<NavLink
					to="/"
					aria-label="Marvel Tracker home"
					className="font-display text-2xl tracking-wider uppercase"
				>
					<span className="text-hero-light">Marvel</span>
					<span className="hidden min-[400px]:inline"> Tracker</span>
				</NavLink>
				<nav className="hidden gap-1 sm:flex" aria-label="Main">
					{topLinks.map((l) => (
						<NavLink
							key={l.to}
							to={l.to}
							end={l.to === "/"}
							className={({ isActive }) =>
								`rounded-lg px-3 py-2 text-sm font-medium ${isActive ? "bg-panel-2 text-white" : "text-muted hover:text-white"}`
							}
						>
							{l.label}
						</NavLink>
					))}
				</nav>
				{me && (
					<div className="flex items-center gap-1">
						<GroupSwitcher />
						<ChatButton />
						<NavLink
							to="/account"
							className="flex items-center gap-2 rounded-lg px-2 py-1 text-sm text-muted hover:text-white"
							title="Account"
						>
							<span className="text-2xl" aria-hidden>
								{me.emoji}
							</span>
							<span className="hidden sm:inline">{me.username}</span>
						</NavLink>
					</div>
				)}
			</header>

			{!online && (
				<p role="status" className="bg-gold/15 px-4 py-2 text-center text-sm text-gold">
					You're offline. Anything you log won't save until you're back.
				</p>
			)}

			<main
				ref={mainRef}
				id="main"
				tabIndex={-1}
				className="flex-1 px-4 pt-4 pb-24 focus:outline-none sm:pb-8"
			>
				{/* Switching groups remounts the page, so it loads that group's data. */}
				{me && !group && needsGroup(pathname) ? <NoGroup /> : <Outlet key={group?.id ?? 0} />}
			</main>
			<ScrollRestoration />

			{/* Thumb-friendly nav on phones. */}
			<nav
				aria-label="Main"
				className="fixed inset-x-0 bottom-0 z-10 flex border-t border-line bg-ink/95 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden"
			>
				{links.map((l) => (
					<NavLink
						key={l.to}
						to={l.to}
						end={l.to === "/"}
						className={({ isActive }) =>
							`flex flex-1 flex-col items-center gap-0.5 py-2 text-xs ${isActive || (l.to === "/leaderboards" && ranksActive) ? "text-white" : "text-muted"}`
						}
					>
						<span className="text-xl" aria-hidden>
							{l.icon}
						</span>
						{l.label}
					</NavLink>
				))}
			</nav>
		</div>
	);
}
