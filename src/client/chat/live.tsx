// One chat connection for the whole app: live messages for whichever thread is open, and the
// unread count on the chat button. Lives in Layout, so it stays open across pages.

import type { ReactNode } from "react";
import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import type { ChatEvent, ChatInbox } from "../../shared/api.ts";
import { api } from "../api.ts";
import { useAuth } from "../auth.tsx";

type Listener = (event: ChatEvent) => void;

type ChatLive = {
	// Threads and unread counts; one copy for the header badge and the chat pages.
	inbox: ChatInbox | null;
	inboxError: string | null;
	unread: number;
	connected: boolean;
	// Goes up on each (re)connect, so open threads refetch whatever they missed.
	epoch: number;
	subscribe: (listener: Listener) => () => void;
	// Recount unread (after reading a thread, say).
	refresh: () => void;
};

const ChatContext = createContext<ChatLive>({
	inbox: null,
	inboxError: null,
	unread: 0,
	connected: false,
	epoch: 0,
	subscribe: () => () => {},
	refresh: () => {},
});

export const useChatLive = () => useContext(ChatContext);

function isChatEvent(v: unknown): v is ChatEvent {
	if (typeof v !== "object" || v === null || !("type" in v)) {
		return false;
	}
	if (v.type === "read") {
		return (
			"thread" in v &&
			typeof v.thread === "string" &&
			"lastReadId" in v &&
			typeof v.lastReadId === "number"
		);
	}
	if ((v.type !== "message" && v.type !== "update") || !("message" in v)) {
		return false;
	}
	const m = v.message;
	return (
		typeof m === "object" &&
		m !== null &&
		"id" in m &&
		typeof m.id === "number" &&
		"thread" in m &&
		typeof m.thread === "string"
	);
}

const scheme = () => (window.location.protocol === "https:" ? "wss" : "ws");

export function ChatProvider({ children }: { children: ReactNode }) {
	const { me, group } = useAuth();
	const meId = me?.id ?? null;
	const [inbox, setInbox] = useState<ChatInbox | null>(null);
	const [inboxError, setInboxError] = useState<string | null>(null);
	const [connected, setConnected] = useState(false);
	const [epoch, setEpoch] = useState(0);
	const listeners = useRef(new Set<Listener>());
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

	// Several events in a row (a burst of messages) make one request.
	const refresh = useCallback(() => {
		clearTimeout(timer.current);
		timer.current = setTimeout(() => {
			api<ChatInbox>("GET", "/chat")
				.then((next) => {
					setInbox(next);
					setInboxError(null);
				})
				.catch((error: unknown) => {
					setInboxError(error instanceof Error ? error.message : "Couldn't load chat");
				});
		}, 150);
	}, []);

	useEffect(() => {
		if (meId === null) {
			return;
		}
		let stopped = false;
		let failures = 0;
		let socket: WebSocket | null = null;
		let retry: ReturnType<typeof setTimeout> | undefined;
		// Counts load even if the live connection can't open.
		refresh();

		function open() {
			const ws = new WebSocket(`${scheme()}://${window.location.host}/api/chat/ws`);
			socket = ws;
			ws.addEventListener("open", () => {
				failures = 0;
				setConnected(true);
				setEpoch((n) => n + 1);
				refresh();
			});
			ws.addEventListener("message", (event) => {
				if (typeof event.data !== "string" || event.data === "pong") {
					return;
				}
				let data: unknown;
				try {
					data = JSON.parse(event.data);
				} catch {
					return;
				}
				if (!isChatEvent(data)) {
					return;
				}
				for (const fn of listeners.current) {
					fn(data);
				}
				refresh();
			});
			ws.addEventListener("close", () => {
				if (socket === ws) {
					socket = null;
				}
				setConnected(false);
				if (stopped) {
					return;
				}
				failures += 1;
				// Keeps trying, more slowly, for as long as the app is open.
				retry = setTimeout(open, Math.min(1000 * 2 ** failures, 30_000));
			});
		}
		open();
		// Keeps phone networks and proxies from dropping a quiet connection.
		const ping = setInterval(() => {
			if (socket?.readyState === WebSocket.OPEN) {
				socket.send("ping");
			}
		}, 25_000);
		// Phones freeze background tabs: reconnect straight away on coming back.
		const onVisible = () => {
			if (document.visibilityState !== "visible") {
				return;
			}
			refresh();
			if (!socket) {
				clearTimeout(retry);
				failures = 0;
				open();
			}
		};
		document.addEventListener("visibilitychange", onVisible);
		return () => {
			stopped = true;
			clearTimeout(retry);
			clearInterval(ping);
			document.removeEventListener("visibilitychange", onVisible);
			socket?.close();
			socket = null;
			setConnected(false);
		};
	}, [meId, refresh]);

	useEffect(() => () => clearTimeout(timer.current), []);

	// The crew room and discussions in the inbox belong to the active group.
	const groupId = group?.id ?? null;
	const shownGroup = useRef(groupId);
	useEffect(() => {
		if (meId !== null && shownGroup.current !== groupId) {
			shownGroup.current = groupId;
			refresh();
		}
	}, [meId, groupId, refresh]);

	const subscribe = useCallback((listener: Listener) => {
		listeners.current.add(listener);
		return () => {
			listeners.current.delete(listener);
		};
	}, []);

	const value = useMemo(
		() => ({
			inbox: meId === null ? null : inbox,
			inboxError,
			unread: meId === null ? 0 : (inbox?.unread ?? 0),
			connected,
			epoch,
			subscribe,
			refresh,
		}),
		[meId, inbox, inboxError, connected, epoch, subscribe, refresh],
	);
	return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}
