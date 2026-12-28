// Pop-ups while the app is open, as small banners that slide in from the left: anything a push
// notification would say (if you want that kind), someone in your circle opening the app, and
// badges you earn. They come over the live connection, so they work with push turned off. Tap one
// to go there; swipe it left or tap ✕ to dismiss.

import type { PointerEvent as ReactPointerEvent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import type { NoticeKind, PushMessage } from "../../shared/api.ts";
import { formatWhen } from "../../shared/when.ts";
import { useChatLive } from "../chat/live.tsx";
import { usePresence } from "../presence.tsx";

type Toast = {
	key: string;
	icon: string;
	title: string;
	body: string;
	url: string;
	/** Show all of the text (the prank screen's pop-ups), not one truncated line. */
	full?: boolean;
};

const SHOW_MS = 5000;
const MAX = 3;

const ICON: Record<NoticeKind | "test", string> = {
	dms: "💬",
	threads: "🗨️",
	crew: "💬",
	parties: "🍿",
	polls: "🗳️",
	quiz: "🧠",
	releases: "🎬",
	friends: "🤝",
	online: "🟢",
	badges: "🏅",
	test: "🔔",
};

const pathOf = (url: string) => url.split(/[?#]/)[0] ?? url;

function fromNotice(n: PushMessage, now: number): Toast {
	return {
		key: n.tag ?? `${n.kind}:${now}:${Math.random()}`,
		icon: ICON[n.kind],
		title: n.title,
		body: n.when === undefined ? n.body : n.body.replaceAll("{when}", formatWhen(n.when, now)),
		url: n.url,
	};
}

export function Toasts() {
	const { subscribe } = useChatLive();
	const { people } = usePresence();
	const { pathname } = useLocation();
	const navigate = useNavigate();
	const [toasts, setToasts] = useState<Array<Toast>>([]);
	// Read inside the subscription without resubscribing on every change.
	const where = useRef({ pathname, people });
	useEffect(() => {
		where.current = { pathname, people };
	}, [pathname, people]);

	const add = useCallback((toast: Toast) => {
		setToasts((current) => [toast, ...current.filter((t) => t.key !== toast.key)].slice(0, MAX));
	}, []);
	const dismiss = useCallback((key: string) => {
		setToasts((current) => current.filter((t) => t.key !== key));
	}, []);
	// Prank pop-ups that came while the app was in the background, shown when it's back.
	const held = useRef<Array<Toast>>([]);
	useEffect(() => {
		const onShow = () => {
			if (document.visibilityState === "visible") {
				for (const t of held.current.splice(0)) {
					add(t);
				}
			}
		};
		document.addEventListener("visibilitychange", onShow);
		return () => document.removeEventListener("visibilitychange", onShow);
	}, [add]);

	useEffect(
		() =>
			subscribe((event) => {
				if (event.type === "prank" && event.prank.kind === "toast") {
					// From the owner's prank screen: looks like any other pop-up.
					const p = event.prank;
					const toast = {
						key: `prank:${p.id}`,
						icon: p.emoji,
						title: p.title,
						body: p.body,
						url: p.url ?? "",
						full: true,
					};
					if (document.visibilityState === "visible") {
						add(toast);
					} else {
						held.current.push(toast);
					}
					return;
				}
				if (document.visibilityState !== "visible") {
					return;
				}
				const now = Date.now();
				if (event.type === "notice") {
					// Already looking at it (the DM or discussion it's about): no need.
					if (pathOf(event.notice.url) === where.current.pathname) {
						return;
					}
					add(fromNotice(event.notice, now));
				} else if (event.type === "presence" && event.online && event.announce) {
					const person = where.current.people.get(event.id);
					if (person) {
						add({
							key: `online:${person.id}`,
							icon: person.emoji,
							title: `${person.displayName} is online`,
							body: "",
							url: `/chat/messages/${person.username}`,
						});
					}
				}
			}),
		[subscribe, add],
	);

	return (
		// Phones: under the top bar. Computers: beside the sidebar, at the top.
		<div className="pointer-events-none fixed top-[calc(var(--bar-top)+0.5rem)] left-0 z-50 flex flex-col items-start gap-1.5 lg:top-4 lg:left-64">
			{toasts.map((t) => (
				<Banner
					key={t.key}
					toast={t}
					onOpen={() => {
						dismiss(t.key);
						if (t.url) {
							void navigate(t.url);
						}
					}}
					onDismiss={dismiss}
				/>
			))}
			<p role="status" className="sr-only">
				{toasts[0] ? `${toasts[0].title}. ${toasts[0].body}` : ""}
			</p>
		</div>
	);
}

const LEAVE_MS = 200;

/** A small banner that slides in from the left edge, and back out. */
function Banner({
	toast,
	onOpen,
	onDismiss,
}: {
	toast: Toast;
	onOpen: () => void;
	onDismiss: (key: string) => void;
}) {
	const { key } = toast;
	const [leaving, setLeaving] = useState(false);
	const [paused, setPaused] = useState(false);
	const [dx, setDx] = useState(0);
	const start = useRef<number | null>(null);
	const moved = useRef(false);

	const close = useCallback(() => setLeaving(true), []);
	useEffect(() => {
		if (!leaving) {
			return;
		}
		const timer = setTimeout(() => onDismiss(key), LEAVE_MS);
		return () => clearTimeout(timer);
	}, [leaving, onDismiss, key]);
	useEffect(() => {
		if (paused || leaving) {
			return;
		}
		// Longer text gets longer to read.
		const timer = setTimeout(close, toast.full ? SHOW_MS + 3000 : SHOW_MS);
		return () => clearTimeout(timer);
	}, [paused, leaving, close, toast.full]);

	// Swipe it back to the left to dismiss (touch and pen); a tap still opens it.
	const down = (e: ReactPointerEvent) => {
		if (e.pointerType !== "mouse") {
			start.current = e.clientX;
			moved.current = false;
		}
	};
	const move = (e: ReactPointerEvent) => {
		if (start.current !== null) {
			const d = Math.min(0, e.clientX - start.current);
			if (d < -8) {
				moved.current = true;
			}
			setDx(d);
		}
	};
	const up = () => {
		if (start.current === null) {
			return;
		}
		start.current = null;
		if (dx < -50) {
			close();
		} else {
			setDx(0);
		}
	};

	return (
		<div
			className={`toast pointer-events-auto flex max-w-[min(22rem,calc(100vw-2.5rem))] items-center ${toast.full ? "rounded-r-2xl" : "rounded-r-full"} border border-l-[3px] border-line border-l-gold bg-panel-2 shadow-lg shadow-black/60 ${leaving ? "banner-out" : "banner-in"}`}
			style={{ transform: dx ? `translateX(${dx}px)` : undefined, touchAction: "pan-y" }}
			onPointerEnter={() => setPaused(true)}
			onPointerLeave={() => setPaused(false)}
			onFocus={() => setPaused(true)}
			onBlur={() => setPaused(false)}
			onPointerDown={down}
			onPointerMove={move}
			onPointerUp={up}
			onPointerCancel={up}
		>
			<button
				type="button"
				className="flex min-h-10 min-w-0 items-center gap-2 py-1.5 pr-1 pl-2.5 text-left text-sm"
				onClick={() => {
					if (!moved.current) {
						onOpen();
					}
				}}
			>
				<span aria-hidden className="shrink-0 text-lg leading-none">
					{toast.icon}
				</span>
				{toast.full ? (
					<span className="min-w-0 py-0.5 break-words">
						<span className="block font-semibold">{toast.title}</span>
						{toast.body && <span className="block text-muted">{toast.body}</span>}
					</span>
				) : (
					<span className="min-w-0 truncate">
						<span className="font-semibold">{toast.title}</span>
						{toast.body && <span className="text-muted"> · {toast.body}</span>}
					</span>
				)}
			</button>
			<button
				type="button"
				aria-label="Dismiss"
				className="mr-1 grid size-8 shrink-0 place-items-center rounded-full text-xs text-muted hover:bg-panel hover:text-white"
				onClick={close}
			>
				<span aria-hidden>✕</span>
			</button>
		</div>
	);
}
