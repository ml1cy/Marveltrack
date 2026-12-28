// The app's frame. Phones and tablets: a top bar (back button, the page's title once you scroll
// past it, the group switcher) and a five-tab bar at the bottom, sized and styled the way iOS or
// Android does it. From the lg breakpoint: a sidebar with every page one click away.
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link, NavLink, Outlet, ScrollRestoration, useLocation, useNavigate } from "react-router";
import { SECTIONS, SECTION_LABEL, SECTION_ROOT, parentFor, sectionFor } from "../../shared/nav.ts";
import type { MeRef, Section } from "../../shared/nav.ts";
import { useAuth } from "../auth.tsx";
import { ChatProvider, useChatLive } from "../chat/live.tsx";
import { PresenceProvider } from "../presence.tsx";
import { PrankLayer } from "./Pranks.tsx";
import { Toasts } from "./Toasts.tsx";
import { platform } from "../platform.ts";
import { syncSubscription } from "../push.ts";
import { useOnline } from "../pwa.ts";
import { GroupSwitcher, NoGroup, needsGroup } from "./groups.tsx";
import { ArrowLeft, BrowseIcon, ChatIcon, ChevronLeft, CrewIcon, HomeIcon } from "./icons.tsx";

const SITE = "Marvel Tracker";

/**
 * On each route change: name the tab after the page's heading (pages render it once their data
 * loads, so watch for it), report whether that heading has scrolled under the top bar (the bar then
 * shows it), and after the first page move focus to the new content so screen readers start there.
 */
function usePage(pathname: string) {
	const mainRef = useRef<HTMLElement>(null);
	const shownPath = useRef<string | null>(null);
	const [heading, setHeading] = useState("");
	const [scrolledPast, setScrolledPast] = useState(false);
	useEffect(() => {
		const main = mainRef.current;
		if (!main) {
			return;
		}
		let watched: Element | null = null;
		const visibility = new IntersectionObserver(
			(entries) => {
				for (const e of entries) {
					setScrolledPast(!e.isIntersecting && e.boundingClientRect.top < 80);
				}
			},
			{ rootMargin: "-64px 0px 0px 0px" },
		);
		const update = () => {
			const h1 = main.querySelector("h1");
			const text = h1?.textContent?.trim() ?? "";
			setHeading(text);
			const title = text ? `${text} · ${SITE}` : SITE;
			if (document.title !== title) {
				document.title = title;
			}
			if (h1 !== watched) {
				if (watched) {
					visibility.unobserve(watched);
				}
				watched = h1;
				setScrolledPast(false);
				if (h1) {
					visibility.observe(h1);
				}
			}
		};
		const first = requestAnimationFrame(update);
		const observer = new MutationObserver(update);
		observer.observe(main, { childList: true, subtree: true, characterData: true });
		if (shownPath.current !== null && shownPath.current !== pathname) {
			main.focus({ preventScroll: true });
		}
		shownPath.current = pathname;
		return () => {
			cancelAnimationFrame(first);
			observer.disconnect();
			visibility.disconnect();
		};
	}, [pathname]);
	return { mainRef, heading, scrolledPast };
}

export function Layout() {
	return (
		<ChatProvider>
			<PresenceProvider>
				<Shell />
			</PresenceProvider>
		</ChatProvider>
	);
}

/**
 * Notifications link to pages in a particular group (`?g=3`): switch to it if you're in it, then
 * drop the parameter. Also re-sends this device's notification subscription now and then.
 */
function useNotificationLinks() {
	const { me, groups, group, switchGroup } = useAuth();
	const { search, pathname, hash } = useLocation();
	const navigate = useNavigate();
	useEffect(() => {
		const params = new URLSearchParams(search);
		if (!me || !params.has("g")) {
			return;
		}
		const wanted = Number(params.get("g"));
		if (groups.some((g) => g.id === wanted) && group?.id !== wanted) {
			switchGroup(wanted);
		}
		params.delete("g");
		const rest = params.toString();
		void navigate(`${pathname}${rest ? `?${rest}` : ""}${hash}`, {
			replace: true,
			preventScrollReset: true,
		});
	}, [me, groups, group, search, pathname, hash, navigate, switchGroup]);
	useEffect(() => {
		if (me) {
			void syncSubscription().catch(() => undefined);
		}
	}, [me]);
}

/**
 * Links to a spot on a page (`/account#notifications`): pages draw that spot once their data loads,
 * so wait up to a few seconds for it, then scroll to it.
 */
function useHashScroll() {
	const { hash, pathname } = useLocation();
	useEffect(() => {
		if (!hash || hash.length < 2) {
			return;
		}
		const id = decodeURIComponent(hash.slice(1));
		const find = () => {
			const el = document.getElementById(id);
			if (el) {
				el.scrollIntoView({ block: "start" });
				return true;
			}
			return false;
		};
		if (find()) {
			return;
		}
		const observer = new MutationObserver(() => {
			if (find()) {
				observer.disconnect();
			}
		});
		observer.observe(document.body, { childList: true, subtree: true });
		const stop = setTimeout(() => observer.disconnect(), 4000);
		return () => {
			observer.disconnect();
			clearTimeout(stop);
		};
	}, [hash, pathname]);
}

const PULL_TRIGGER = 72;

/**
 * Pull down from the top of a page to reload it. Installed apps get no browser pull-to-refresh
 * (iOS standalone has none at all), so the app does its own on touch devices when installed. Not
 * on live pages (chat, a quiz game) or the tier editor, where dragging is how you use them.
 */
function usePullToRefresh(enabled: boolean, onRefresh: () => void): number {
	const [pull, setPull] = useState(0);
	useEffect(() => {
		if (!enabled) {
			return;
		}
		let startY: number | null = null;
		let distance = 0;
		const start = (e: TouchEvent) => {
			const touch = e.touches[0];
			const sheetOpen = document.body.style.overflow === "hidden";
			startY =
				window.scrollY <= 0 && e.touches.length === 1 && touch && !sheetOpen ? touch.clientY : null;
			distance = 0;
		};
		const move = (e: TouchEvent) => {
			const touch = e.touches[0];
			if (startY === null || !touch) {
				return;
			}
			if (window.scrollY > 0) {
				startY = null;
				setPull(0);
				return;
			}
			distance = Math.max(0, touch.clientY - startY);
			setPull(Math.min(distance, PULL_TRIGGER * 1.6));
		};
		const end = () => {
			if (startY !== null && distance >= PULL_TRIGGER) {
				onRefresh();
			}
			startY = null;
			distance = 0;
			setPull(0);
		};
		window.addEventListener("touchstart", start, { passive: true });
		window.addEventListener("touchmove", move, { passive: true });
		window.addEventListener("touchend", end);
		window.addEventListener("touchcancel", end);
		return () => {
			window.removeEventListener("touchstart", start);
			window.removeEventListener("touchmove", move);
			window.removeEventListener("touchend", end);
			window.removeEventListener("touchcancel", end);
		};
	}, [enabled, onRefresh]);
	return pull;
}

function PullIndicator({ pull }: { pull: number }) {
	if (pull <= 4) {
		return null;
	}
	const ready = pull >= PULL_TRIGGER;
	return (
		<div
			aria-hidden
			className="pointer-events-none fixed inset-x-0 z-30 flex justify-center"
			style={{ top: `calc(var(--bar-top) + ${Math.min(pull, PULL_TRIGGER) / 2}px)` }}
		>
			<span
				className={`grid size-9 place-items-center rounded-full border border-line bg-panel text-lg shadow-lg shadow-black/50 transition-colors ${ready ? "text-gold" : "text-muted"}`}
				style={{
					opacity: Math.min(1, pull / PULL_TRIGGER),
					transform: `rotate(${ready ? 180 : (pull / PULL_TRIGGER) * 180}deg)`,
				}}
			>
				↓
			</span>
		</div>
	);
}

/** Desktop: "/" jumps to the catalog search from anywhere that isn't a text field. */
function useSearchShortcut() {
	const navigate = useNavigate();
	useEffect(() => {
		if (platform.shell !== "desktop") {
			return;
		}
		const onKey = (e: KeyboardEvent) => {
			const typing =
				document.activeElement?.matches("input, textarea, select, [contenteditable]") ?? false;
			if (e.key !== "/" || typing || e.metaKey || e.ctrlKey || e.altKey) {
				return;
			}
			e.preventDefault();
			const box = document.querySelector<HTMLInputElement>("#catalog-search");
			if (box) {
				box.focus();
			} else {
				void navigate("/catalog", { state: { focusSearch: true } });
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [navigate]);
}

function Shell() {
	const { me, group } = useAuth();
	const { pathname } = useLocation();
	useNotificationLinks();
	useSearchShortcut();
	useHashScroll();
	const online = useOnline();
	const meRef: MeRef = me ? { username: me.username, id: me.id } : null;
	const section = sectionFor(pathname, meRef);
	const parent = parentFor(pathname, meRef);
	const { mainRef, heading, scrolledPast } = usePage(pathname);
	const [refreshes, setRefreshes] = useState(0);
	const refresh = useCallback(() => setRefreshes((n) => n + 1), []);
	const livePage =
		section === "chat" || /^\/quiz\/./.test(pathname) || /^\/tiers\/?$/.test(pathname);
	const pull = usePullToRefresh(platform.touch && platform.standalone && !livePage, refresh);

	return (
		<div className="min-h-dvh lg:pl-64">
			<a
				href="#main"
				className="sr-only rounded-lg bg-gold px-3 py-2 font-semibold text-ink focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50"
			>
				Skip to content
			</a>
			<Sidebar section={section} />
			<TopBar parent={parent} title={scrolledPast ? heading : ""} />
			<PullIndicator pull={pull} />

			{!online && (
				<p role="status" className="bg-gold/15 px-4 py-2 text-center text-sm text-gold">
					You're offline. Anything you log won't save until you're back.
				</p>
			)}

			<main
				ref={mainRef}
				id="main"
				tabIndex={-1}
				className="mx-auto w-full max-w-4xl px-4 pt-3 pb-[calc(var(--bar-bottom)+1.5rem)] focus:outline-none sm:px-6 lg:px-8 lg:pt-8 lg:pb-12"
			>
				{/* Switching groups (or pulling to refresh) remounts the page, so it loads afresh. */}
				{me && !group && needsGroup(pathname) ? (
					<NoGroup />
				) : (
					<Outlet key={`${group?.id ?? 0}:${refreshes}`} />
				)}
			</main>
			<ScrollRestoration />
			<Toasts />
			<PrankLayer />
			<TabBar section={section} />
		</div>
	);
}

// ---------- Phones and tablets: top bar ----------

function BackButton({ parent }: { parent: { to: string; label: string } }) {
	const navigate = useNavigate();
	// React Router counts this visit's history entries; with none before this page, go up instead.
	const state: unknown = window.history.state;
	const hasHistory =
		typeof state === "object" &&
		state !== null &&
		"idx" in state &&
		typeof state.idx === "number" &&
		state.idx > 0;
	const label = hasHistory ? "Back" : parent.label;
	const go = () => {
		if (hasHistory) {
			void navigate(-1);
		} else {
			void navigate(parent.to);
		}
	};
	return (
		<button
			type="button"
			onClick={go}
			aria-label={hasHistory ? "Back" : `Back to ${parent.label}`}
			className="-ml-2 flex h-11 min-w-11 items-center gap-0.5 rounded-lg pr-2 text-gold active:opacity-60 android:size-12 android:justify-center android:rounded-full android:p-0 android:text-zinc-100 android:active:bg-white/10"
		>
			<span className="android:hidden">
				<ChevronLeft className="size-7" />
			</span>
			<span className="hidden android:block">
				<ArrowLeft />
			</span>
			<span className="max-w-28 truncate text-[17px] android:hidden">{label}</span>
		</button>
	);
}

function TopBar({
	parent,
	title,
}: {
	parent: { to: string; label: string } | null;
	title: string;
}) {
	return (
		<header className="top-bar sticky top-0 z-20 border-b border-transparent bg-ink/85 pt-[env(safe-area-inset-top)] backdrop-blur-xl transition-colors lg:hidden android:bg-ink android:backdrop-blur-none">
			<div className="relative flex h-12 items-center gap-2 px-4 ios:h-11 android:h-16 android:gap-1">
				<div className="flex min-w-0 flex-1 items-center">
					{parent ? (
						<BackButton parent={parent} />
					) : (
						<Link
							to="/"
							aria-label="Marvel Tracker home"
							className="font-display text-2xl leading-none tracking-wider text-hero-light uppercase"
						>
							Marvel
						</Link>
					)}
					{/* Android puts the title next to the arrow; iOS centres it. */}
					<p
						aria-hidden
						className={`hidden min-w-0 truncate text-[22px] font-normal android:ml-2 android:block ${title ? "opacity-100" : "opacity-0"} transition-opacity`}
					>
						{title}
					</p>
				</div>
				<p
					aria-hidden
					className={`pointer-events-none absolute inset-x-28 truncate text-center text-[17px] font-semibold android:hidden ${title ? "opacity-100" : "opacity-0"} transition-opacity`}
				>
					{title}
				</p>
				<div className="flex shrink-0 items-center">
					<GroupSwitcher compact={parent !== null} />
				</div>
			</div>
		</header>
	);
}

// ---------- Phones and tablets: tab bar ----------

function TabIcon({ section, active }: { section: Section; active: boolean }) {
	const { me } = useAuth();
	switch (section) {
		case "home":
			return <HomeIcon filled={active} />;
		case "browse":
			return <BrowseIcon filled={active} />;
		case "crew":
			return <CrewIcon filled={active} />;
		case "chat":
			return <ChatIcon filled={active} />;
		case "you":
			return (
				<span
					aria-hidden
					className={`grid size-7 place-items-center rounded-full text-lg leading-none ${active ? "bg-gold/20 ring-2 ring-gold" : "bg-panel-2"}`}
				>
					{me?.emoji ?? "🙂"}
				</span>
			);
		default:
			return null;
	}
}

function UnreadBadge({ count, className = "" }: { count: number; className?: string }) {
	if (count <= 0) {
		return null;
	}
	return (
		<span
			aria-hidden
			className={`min-w-[18px] rounded-full bg-hero px-1 text-center text-[11px] leading-[18px] font-bold text-white ring-2 ring-ink ${className}`}
		>
			{count > 99 ? "99+" : count}
		</span>
	);
}

function TabBar({ section }: { section: Section }) {
	const { unread } = useChatLive();
	const { pathname } = useLocation();
	return (
		<nav
			aria-label="Main"
			className="tab-bar fixed inset-x-0 bottom-0 z-20 border-t border-line/80 bg-ink/85 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden android:border-t-0 android:bg-panel android:backdrop-blur-none"
		>
			<ul className="mx-auto flex max-w-xl">
				{SECTIONS.map((s) => {
					const active = s === section;
					const root = SECTION_ROOT[s];
					const label =
						s === "chat" && unread > 0 ? `${SECTION_LABEL[s]}, ${unread} unread` : SECTION_LABEL[s];
					return (
						<li key={s} className="flex-1">
							<Link
								to={root}
								aria-current={active ? "page" : undefined}
								aria-label={label}
								onClick={() => {
									// Tapping the tab you're on, at its top page, scrolls back to the top.
									if (active && pathname === root) {
										window.scrollTo({ top: 0, behavior: "smooth" });
									}
								}}
								className={`group flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium ios:h-[3.0625rem] ios:text-[10px] android:h-20 android:gap-1 android:text-xs ${active ? "text-gold android:text-zinc-100" : "text-muted active:text-zinc-300"}`}
							>
								<span
									className={`relative grid h-7 place-items-center android:h-8 android:w-16 android:rounded-full android:transition-colors ${active ? "android:bg-gold/20 android:text-gold" : "android:group-active:bg-white/10"}`}
								>
									<TabIcon section={s} active={active} />
									{s === "chat" && (
										<UnreadBadge
											count={unread}
											className="absolute -top-1 left-[calc(50%+4px)] android:top-0 android:left-[calc(50%+8px)]"
										/>
									)}
								</span>
								<span aria-hidden>{SECTION_LABEL[s]}</span>
							</Link>
						</li>
					);
				})}
			</ul>
		</nav>
	);
}

// ---------- Desktop: sidebar ----------

const sideLink = ({ isActive }: { isActive: boolean }) =>
	`flex min-h-8 items-center gap-3 rounded-lg px-3 text-sm ${isActive ? "bg-panel-2 font-semibold text-white" : "text-zinc-400 hover:bg-panel hover:text-white"}`;

function SideSection({
	to,
	label,
	icon,
	active,
	badge,
	children,
}: {
	to: string;
	label: string;
	icon: ReactNode;
	active: boolean;
	badge?: number;
	children?: ReactNode;
}) {
	return (
		<li>
			<Link
				to={to}
				aria-current={active ? "page" : undefined}
				className={`flex min-h-10 items-center gap-3 rounded-lg px-3 font-semibold ${active ? "text-gold" : "text-zinc-200 hover:bg-panel"}`}
			>
				<span className="grid size-6 place-items-center">{icon}</span>
				<span className="flex-1">{label}</span>
				{badge !== undefined && <UnreadBadge count={badge} className="ring-0" />}
				{badge !== undefined && badge > 0 && <span className="sr-only">, {badge} unread</span>}
			</Link>
			{children && (
				<ul className="mt-0.5 mb-2 ml-6 space-y-0.5 border-l border-line pl-3">{children}</ul>
			)}
		</li>
	);
}

function SubLink({ to, label, end = false }: { to: string; label: string; end?: boolean }) {
	return (
		<li>
			<NavLink to={to} end={end} className={sideLink}>
				{label}
			</NavLink>
		</li>
	);
}

function Sidebar({ section }: { section: Section }) {
	const { me } = useAuth();
	const { unread } = useChatLive();
	const [year] = useState(() => new Date().getFullYear());
	const mine = me ? (me.username ?? String(me.id)) : "";
	return (
		<aside className="fixed inset-y-0 left-0 z-20 hidden w-64 flex-col gap-4 overflow-y-auto border-r border-line bg-ink px-3 py-5 lg:flex">
			<Link
				to="/"
				aria-label="Marvel Tracker home"
				className="px-3 font-display text-3xl leading-none tracking-wider uppercase"
			>
				<span className="text-hero-light">Marvel</span> Tracker
			</Link>
			<GroupSwitcher wide />
			<nav aria-label="Main">
				<ul className="space-y-1">
					<SideSection
						to="/"
						label="Home"
						icon={<HomeIcon filled={section === "home"} />}
						active={section === "home"}
					/>
					<SideSection
						to="/catalog"
						label="Browse"
						icon={<BrowseIcon filled={section === "browse"} />}
						active={section === "browse"}
					/>
					<SideSection
						to="/crew"
						label="Crew"
						icon={<CrewIcon filled={section === "crew"} />}
						active={section === "crew"}
					>
						<SubLink to="/lists/pick" label="What should we watch?" />
						<SubLink to="/lists" label="Watch queue" end />
						<SubLink to="/lists/polls" label="Polls" />
						<SubLink to="/parties" label="Watch parties" />
						<SubLink to="/quiz" label="Quiz" />
						<SubLink to="/leaderboards" label="Leaderboards" />
						<SubLink to="/tiers/group" label="Tier lists" />
						<SubLink to="/activity" label="Activity" />
						<SubLink to={`/review/${year}`} label={`${year} in review`} />
					</SideSection>
					<SideSection
						to="/chat"
						label="Chat"
						icon={<ChatIcon filled={section === "chat"} />}
						active={section === "chat"}
						badge={unread}
					/>
					<SideSection
						to="/me"
						label="You"
						icon={
							<span aria-hidden className="text-xl leading-none">
								{me?.emoji}
							</span>
						}
						active={section === "you"}
					>
						<SubLink to={`/u/${mine}`} label="Profile" />
						<SubLink to="/tiers" label="Tier list" end />
						<SubLink to={`/lists/${mine}`} label="Watchlist" />
						<SubLink to="/friends" label="Friends" />
						<SubLink to="/groups" label="Groups" end />
						<SubLink to="/account" label="Settings" />
						{me?.owner && <SubLink to="/pranks" label="Pranks" />}
						{me?.role === "admin" && <SubLink to="/admin" label="Admin" />}
					</SideSection>
				</ul>
			</nav>
			<p className="mt-auto px-3 text-xs text-muted">
				Press <kbd className="rounded border border-line px-1 font-sans">/</kbd> to search
			</p>
		</aside>
	);
}
