// Pop-ups while the app is open: anything a push notification would say (if you want that kind),
// someone in your circle coming online after a while away, and badges you earn. They come over
// the live connection, so they work with push turned off. Tap one to go there.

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
};

const SHOW_MS = 6000;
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

	useEffect(
		() =>
			subscribe((event) => {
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
							body: "Say hi",
							url: `/chat/messages/${person.id}`,
						});
					}
				}
			}),
		[subscribe, add],
	);

	return (
		<div className="pointer-events-none fixed inset-x-0 top-[calc(var(--bar-top)+0.5rem)] z-50 flex flex-col items-center gap-2 px-3 lg:top-auto lg:right-6 lg:bottom-6 lg:left-auto lg:w-96 lg:flex-col-reverse lg:items-end lg:px-0">
			{toasts.map((t) => (
				<ToastCard
					key={t.key}
					toast={t}
					onOpen={() => {
						dismiss(t.key);
						void navigate(t.url);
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

function ToastCard({
	toast,
	onOpen,
	onDismiss,
}: {
	toast: Toast;
	onOpen: () => void;
	onDismiss: (key: string) => void;
}) {
	const { key } = toast;
	const onClose = useCallback(() => onDismiss(key), [onDismiss, key]);
	const [paused, setPaused] = useState(false);
	const [dx, setDx] = useState(0);
	const start = useRef<number | null>(null);
	const moved = useRef(false);

	useEffect(() => {
		if (paused) {
			return;
		}
		const timer = setTimeout(onClose, SHOW_MS);
		return () => clearTimeout(timer);
	}, [paused, onClose]);

	// Swipe sideways to dismiss (touch and pen); a tap still opens it.
	const down = (e: ReactPointerEvent) => {
		if (e.pointerType !== "mouse") {
			start.current = e.clientX;
			moved.current = false;
		}
	};
	const move = (e: ReactPointerEvent) => {
		if (start.current !== null) {
			const d = e.clientX - start.current;
			if (Math.abs(d) > 8) {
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
		if (Math.abs(dx) > 80) {
			onClose();
		} else {
			setDx(0);
		}
	};

	return (
		<div
			className="toast pointer-events-auto flex w-full max-w-sm items-stretch overflow-hidden rounded-2xl border border-line bg-panel-2 shadow-xl shadow-black/60 android:rounded-3xl"
			style={{
				transform: dx ? `translateX(${dx}px)` : undefined,
				opacity: dx ? Math.max(0.2, 1 - Math.abs(dx) / 200) : undefined,
				touchAction: "pan-y",
			}}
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
				className="flex min-w-0 flex-1 items-start gap-3 p-3 text-left"
				onClick={() => {
					if (!moved.current) {
						onOpen();
					}
				}}
			>
				<span
					aria-hidden
					className="grid size-9 shrink-0 place-items-center rounded-full bg-panel text-xl"
				>
					{toast.icon}
				</span>
				<span className="min-w-0">
					<span className="block truncate text-sm font-semibold">{toast.title}</span>
					<span className="line-clamp-2 text-sm text-muted">{toast.body}</span>
				</span>
			</button>
			<button
				type="button"
				aria-label="Dismiss"
				className="grid w-10 shrink-0 place-items-center text-muted hover:text-white"
				onClick={onClose}
			>
				<span aria-hidden>✕</span>
			</button>
		</div>
	);
}
