// Who's online: a snapshot of your circle from /api/presence, kept current by the live
// connection's presence events, and refetched after each reconnect (events may have been missed).

import type { ReactNode } from "react";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { PresenceEntry, PresenceEvent, PresenceSnapshot } from "../shared/api.ts";
import { lastSeenText } from "../shared/when.ts";
import { api } from "./api.ts";
import { useAuth } from "./auth.tsx";
import { useChatLive } from "./chat/live.tsx";

type Presence = {
	// Your own status is hidden (and so everyone else's is too). Null until loaded.
	hidden: boolean | null;
	people: Map<number, PresenceEntry>;
	setHidden: (hidden: boolean) => Promise<void>;
};

const PresenceContext = createContext<Presence>({
	hidden: null,
	people: new Map(),
	setHidden: async () => {},
});

export const usePresence = () => useContext(PresenceContext);

/** One person's status, or null when it isn't shared with you. */
export function usePerson(id: number | null | undefined): PresenceEntry | null {
	const { people } = usePresence();
	return id === null || id === undefined ? null : (people.get(id) ?? null);
}

const toMap = (snapshot: PresenceSnapshot) => new Map(snapshot.people.map((p) => [p.id, p]));

export function PresenceProvider({ children }: { children: ReactNode }) {
	const { me } = useAuth();
	const meId = me?.id ?? null;
	const { epoch, subscribe } = useChatLive();
	const [hidden, setHiddenState] = useState<boolean | null>(null);
	const [people, setPeople] = useState<Map<number, PresenceEntry>>(() => new Map());
	const [stale, setStale] = useState(0);

	useEffect(() => {
		if (meId === null) {
			return;
		}
		let gone = false;
		api<PresenceSnapshot>("GET", "/presence")
			.then((snapshot) => {
				if (!gone) {
					setHiddenState(snapshot.hidden);
					setPeople(toMap(snapshot));
				}
			})
			.catch(() => undefined);
		return () => {
			gone = true;
		};
	}, [meId, epoch, stale]);

	useEffect(
		() =>
			subscribe((event) => {
				if (event.type !== "presence") {
					return;
				}
				setPeople((current) => apply(current, event, () => setStale((n) => n + 1)));
			}),
		[subscribe],
	);

	// The switch moves straight away, and back if saving fails.
	const setHidden = useCallback(async (next: boolean) => {
		setHiddenState(next);
		try {
			const snapshot = await api<PresenceSnapshot>("PUT", "/presence", { hidden: next });
			setHiddenState(snapshot.hidden);
			setPeople(toMap(snapshot));
		} catch (error) {
			setHiddenState(!next);
			throw error;
		}
	}, []);

	const value = useMemo(
		() => ({ hidden: meId === null ? null : hidden, people, setHidden }),
		[meId, hidden, people, setHidden],
	);
	return <PresenceContext.Provider value={value}>{children}</PresenceContext.Provider>;
}

function apply(
	current: Map<number, PresenceEntry>,
	event: PresenceEvent,
	unknown: () => void,
): Map<number, PresenceEntry> {
	const person = current.get(event.id);
	if (!person) {
		// Someone new to your circle (a friend just accepted): fetch who they are.
		unknown();
		return current;
	}
	const next = new Map(current);
	if (!event.online && event.at === null) {
		// They hid their status.
		next.delete(event.id);
		return next;
	}
	next.set(event.id, {
		...person,
		online: event.online,
		lastSeenAt: event.online ? person.lastSeenAt : (event.at ?? person.lastSeenAt),
	});
	return next;
}

/**
 * A green dot on an avatar, for someone online. Put it inside a `relative` box. It carries its own
 * text for screen readers.
 */
export function OnlineDot({
	id,
	className = "",
}: {
	id: number | null | undefined;
	className?: string;
}) {
	const person = usePerson(id);
	if (!person?.online) {
		return null;
	}
	return (
		<span
			className={`absolute right-0 bottom-0 block size-3 rounded-full bg-emerald-400 ring-2 ring-panel ${className}`}
		>
			<span className="sr-only">(online)</span>
		</span>
	);
}

/** A member's emoji with the online dot on it. */
export function Avatar({
	id,
	emoji,
	className = "text-2xl",
	faded = false,
	dot = "",
}: {
	id: number | null | undefined;
	emoji: string;
	className?: string;
	faded?: boolean;
	dot?: string;
}) {
	return (
		<span className={`relative inline-flex shrink-0 leading-none ${className}`}>
			<span aria-hidden className={faded ? "opacity-40" : ""}>
				{emoji}
			</span>
			<OnlineDot id={id} className={dot} />
		</span>
	);
}

/** "Online" or "Active 5m ago", or nothing when their status isn't shared. */
export function StatusLine({
	id,
	className = "",
}: {
	id: number | null | undefined;
	className?: string;
}) {
	const person = usePerson(id);
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 60_000);
		return () => clearInterval(timer);
	}, []);
	if (!person) {
		return null;
	}
	if (person.online) {
		return (
			<span className={`inline-flex items-center gap-1.5 text-emerald-300 ${className}`}>
				<span aria-hidden className="size-2 rounded-full bg-emerald-400" />
				Online
			</span>
		);
	}
	const text = lastSeenText(person.lastSeenAt, now);
	return text ? <span className={`text-muted ${className}`}>{text}</span> : null;
}

/** Account: show or hide your online status. */
export function PresenceSettings() {
	const { hidden, setHidden } = usePresence();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	return (
		<section className="space-y-2 rounded-2xl border border-line bg-panel p-4">
			<h2 id="online-status" className="scroll-mt-28 font-semibold">
				Online status
			</h2>
			<label className="flex min-h-12 cursor-pointer items-start gap-3 rounded-lg px-2 py-1.5 hover:bg-panel-2">
				<input
					type="checkbox"
					className="mt-1 size-4 shrink-0 accent-hero"
					checked={hidden === false}
					disabled={hidden === null || busy}
					onChange={async (e) => {
						setBusy(true);
						setError(null);
						try {
							await setHidden(!e.target.checked);
						} catch (error_) {
							setError(error_ instanceof Error ? error_.message : "Couldn't save that");
						} finally {
							setBusy(false);
						}
					}}
				/>
				<span className="text-sm">
					Show when I'm online
					<span className="block text-xs text-muted">
						People in your groups and your friends see a green dot while you have the app open, and
						when you were last on. Turn it off and you won't see theirs either.
					</span>
				</span>
			</label>
			{error && (
				<p role="alert" className="text-sm text-hero-light">
					{error}
				</p>
			)}
		</section>
	);
}
