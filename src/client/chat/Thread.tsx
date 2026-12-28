// A chat thread: messages, live updates, reactions, and the box to write in. Used by the crew
// room, DMs and the discussion on each movie and season.

import type { FormEvent, KeyboardEvent, PointerEvent, ReactNode } from "react";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router";
import type {
	CatalogItem,
	ChatMessage,
	ChatThreadView,
	Member,
	TierItem,
} from "../../shared/api.ts";
import { CHAT_MESSAGE_MAX, CHAT_REACTIONS } from "../../shared/api.ts";
import { api } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { ItemPicker, Sheet, itemLabel } from "../components/items.tsx";
import { ErrorNote, Spinner } from "../components/ui.tsx";
import { Poster } from "../components/watch.tsx";
import { useChatLive } from "./live.tsx";

const LOADED = new Date();
// Messages from the same person this close together share one header.
const GROUP_MS = 5 * 60_000;
// Within this distance of the bottom, new messages keep the view pinned there.
const PIN_PX = 140;

const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

function dayKey(ms: number) {
	const d = new Date(ms);
	return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function dayLabel(ms: number): string {
	const yesterday = new Date(LOADED);
	yesterday.setDate(yesterday.getDate() - 1);
	if (dayKey(ms) === dayKey(LOADED.getTime())) {
		return "Today";
	}
	if (dayKey(ms) === dayKey(yesterday.getTime())) {
		return "Yesterday";
	}
	const d = new Date(ms);
	return d.toLocaleDateString(undefined, {
		weekday: "short",
		month: "short",
		day: "numeric",
		year: d.getFullYear() === LOADED.getFullYear() ? undefined : "numeric",
	});
}

const timeLabel = (ms: number) =>
	new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

const URL_PATTERN = /(https?:\/\/[^\s<>"]+)/g;

/** Plain text with http(s) links made clickable. Nothing else is interpreted. */
function Linkified({ text }: { text: string }) {
	const parts = text.split(URL_PATTERN);
	return parts.map((part, i) => {
		if (i % 2 === 0) {
			return <Fragment key={i}>{part}</Fragment>;
		}
		// Sentence punctuation after a link isn't part of it.
		const trail = /[.,!?;:)\]]+$/.exec(part)?.[0] ?? "";
		const href = trail ? part.slice(0, -trail.length) : part;
		return (
			<Fragment key={i}>
				<a
					href={href}
					target="_blank"
					rel="noopener noreferrer nofollow"
					className="break-all text-gold underline"
				>
					{href}
				</a>
				{trail}
			</Fragment>
		);
	});
}

function ItemCard({ item }: { item: TierItem }) {
	return (
		<Link
			to={`/t/${item.slug}`}
			className="mt-1.5 flex w-fit max-w-full items-center gap-2.5 rounded-lg border border-line bg-panel-2 p-1.5 pr-3 hover:border-zinc-500"
		>
			<Poster path={item.posterPath} name={itemLabel(item)} size="w92" className="w-9 shrink-0" />
			<span className="min-w-0 text-sm font-semibold">{itemLabel(item)}</span>
		</Link>
	);
}

function Reactions({
	message,
	members,
	meId,
	onReact,
}: {
	message: ChatMessage;
	members: Map<number, Member>;
	meId: number;
	onReact: (emoji: string, on: boolean) => void;
}) {
	if (message.reactions.length === 0) {
		return null;
	}
	return (
		<ul className="mt-1 flex flex-wrap gap-1">
			{message.reactions.map((r) => {
				const mine = r.userIds.includes(meId);
				const names = r.userIds.map((id) => members.get(id)?.displayName ?? "Someone").join(", ");
				return (
					<li key={r.emoji}>
						<button
							type="button"
							aria-pressed={mine}
							onClick={() => onReact(r.emoji, !mine)}
							title={names}
							aria-label={`${r.emoji} ${r.userIds.length}: ${names}`}
							className={`inline-flex min-h-7 items-center gap-1 rounded-full border px-2 text-xs ${mine ? "border-gold bg-gold/15 text-white" : "border-line bg-panel-2 text-zinc-300 hover:border-zinc-500"}`}
						>
							<span aria-hidden>{r.emoji}</span>
							<span aria-hidden>{r.userIds.length}</span>
						</button>
					</li>
				);
			})}
		</ul>
	);
}

/** The message text, or a blur over it when it could spoil something for this reader. */
function Body({
	message,
	blurReason,
	revealed,
	onReveal,
}: {
	message: ChatMessage;
	blurReason: string | null;
	revealed: boolean;
	onReveal: () => void;
}) {
	if (message.deleted) {
		return <p className="text-sm text-muted italic">Message deleted</p>;
	}
	const text = message.body && (
		<p className="text-[0.9375rem] break-words whitespace-pre-wrap text-zinc-100">
			<Linkified text={message.body} />
			{message.editedAt !== null && <span className="text-xs text-muted"> (edited)</span>}
		</p>
	);
	if (!blurReason || revealed || !message.body) {
		return (
			<>
				{text}
				{message.item && <ItemCard item={message.item} />}
			</>
		);
	}
	return (
		<>
			<div className="relative mt-0.5 min-h-12 overflow-hidden rounded-lg">
				<p aria-hidden className="line-clamp-3 text-sm text-zinc-200 blur-sm select-none">
					{message.body}
				</p>
				<button
					type="button"
					onClick={onReveal}
					className="absolute inset-0 flex flex-col items-center justify-center gap-0.5 bg-ink/60 px-3 text-center text-xs"
				>
					<span className="font-semibold text-gold">⚠️ Possible spoilers</span>
					<span className="text-muted">{blurReason} Tap to read anyway.</span>
				</button>
			</div>
			{message.item && <ItemCard item={message.item} />}
		</>
	);
}

function MessageSheet({
	message,
	mine,
	canDelete,
	onReact,
	onEdit,
	onDelete,
	onClose,
}: {
	message: ChatMessage;
	mine: Set<string>;
	canDelete: boolean;
	onReact: (emoji: string, on: boolean) => void;
	onEdit: (() => void) | null;
	onDelete: () => void;
	onClose: () => void;
}) {
	const [confirming, setConfirming] = useState(false);
	return (
		<Sheet title="Message" onClose={onClose}>
			<div role="group" aria-label="React" className="flex justify-between gap-1">
				{CHAT_REACTIONS.map((emoji) => (
					<button
						key={emoji}
						type="button"
						aria-pressed={mine.has(emoji)}
						aria-label={`React with ${emoji}`}
						onClick={() => {
							onReact(emoji, !mine.has(emoji));
							onClose();
						}}
						className={`grid size-12 place-items-center rounded-xl border text-2xl ${mine.has(emoji) ? "border-gold bg-gold/15" : "border-line bg-panel-2 hover:border-zinc-500"}`}
					>
						<span aria-hidden>{emoji}</span>
					</button>
				))}
			</div>
			{onEdit && (
				<button
					type="button"
					onClick={() => {
						onEdit();
						onClose();
					}}
					className="w-full rounded-lg border border-line px-3 py-2.5 text-left text-sm hover:border-zinc-500"
				>
					Edit message
				</button>
			)}
			{canDelete &&
				(confirming ? (
					<div className="flex items-center gap-2 rounded-lg border border-hero/50 p-2 text-sm">
						<span className="flex-1">Delete this message for everyone?</span>
						<button
							type="button"
							onClick={() => setConfirming(false)}
							className="rounded-lg px-3 py-2 text-muted hover:text-white"
						>
							Keep
						</button>
						<button
							type="button"
							onClick={() => {
								onDelete();
								onClose();
							}}
							className="rounded-lg bg-hero px-3 py-2 font-semibold text-white hover:bg-hero-dark"
						>
							Delete
						</button>
					</div>
				) : (
					<button
						type="button"
						onClick={() => setConfirming(true)}
						className="w-full rounded-lg border border-line px-3 py-2.5 text-left text-sm text-hero-light hover:border-hero"
					>
						Delete message
					</button>
				))}
			<p className="text-xs text-muted">
				Sent {new Date(message.createdAt).toLocaleString()}
				{message.editedAt !== null && `, edited ${new Date(message.editedAt).toLocaleString()}`}
			</p>
		</Sheet>
	);
}

function EditBox({
	message,
	onSave,
	onCancel,
}: {
	message: ChatMessage;
	onSave: (body: string) => Promise<void>;
	onCancel: () => void;
}) {
	const [body, setBody] = useState(message.body);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	async function save(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		setError(null);
		try {
			await onSave(body);
		} catch (error_) {
			setError(errorText(error_, "Couldn't save that"));
			setBusy(false);
		}
	}
	return (
		<form onSubmit={(e) => void save(e)} className="mt-1 space-y-2">
			<label className="sr-only" htmlFor={`edit-${message.id}`}>
				Edit message
			</label>
			<textarea
				id={`edit-${message.id}`}
				autoFocus
				value={body}
				maxLength={CHAT_MESSAGE_MAX}
				onChange={(e) => setBody(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === "Escape") {
						onCancel();
					}
				}}
				rows={3}
				className="w-full resize-y rounded-lg border border-line bg-ink px-3 py-2 text-sm"
			/>
			<ErrorNote error={error} />
			<div className="flex gap-2">
				<button
					type="submit"
					disabled={busy || body.trim() === ""}
					className="rounded-lg bg-hero px-3 py-1.5 text-sm font-semibold text-white hover:bg-hero-dark disabled:opacity-50"
				>
					Save
				</button>
				<button
					type="button"
					onClick={onCancel}
					className="rounded-lg px-3 py-1.5 text-sm text-muted hover:text-white"
				>
					Cancel
				</button>
			</div>
		</form>
	);
}

/**
 * Pressing Send (or the spoiler switch) keeps the focus, and the keyboard, in the message box.
 * Otherwise the tab bar comes back mid-tap on phones (it hides while typing), the layout jumps,
 * and the tap can land beside the button.
 */
function keepTyping(e: PointerEvent<HTMLButtonElement>) {
	e.preventDefault();
}

function Composer({
	thread,
	placeholder,
	spoilers,
	members,
	onSent,
}: {
	thread: ChatThreadView;
	placeholder: string;
	// Crew room and DMs can flag spoilers; item threads blur by watch state.
	spoilers: boolean;
	members: Array<Member>;
	onSent: (m: ChatMessage) => void;
}) {
	const [body, setBody] = useState("");
	const [spoiler, setSpoiler] = useState(false);
	const [item, setItem] = useState<CatalogItem | null>(null);
	const [picking, setPicking] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const box = useRef<HTMLTextAreaElement>(null);

	// Grows with the text, up to about six lines.
	useLayoutEffect(() => {
		const el = box.current;
		if (el) {
			el.style.height = "auto";
			el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
		}
	}, [body]);

	const canSend = !busy && (body.trim() !== "" || item !== null);

	async function send(e?: FormEvent) {
		e?.preventDefault();
		if (!canSend) {
			return;
		}
		setBusy(true);
		setError(null);
		const sent = body;
		try {
			const { message } = await api<{ message: ChatMessage }>(
				"POST",
				`/chat/threads/${thread.ref}/messages`,
				{
					body: sent,
					spoiler: spoilers && spoiler,
					item: item ? { targetType: item.targetType, targetId: item.targetId } : null,
				},
			);
			onSent(message);
			// Anything typed while it was sending stays.
			setBody((current) => (current === sent ? "" : current));
			setItem(null);
			setSpoiler(false);
			box.current?.focus();
		} catch (error_) {
			setError(errorText(error_, "Couldn't send that"));
		} finally {
			setBusy(false);
		}
	}

	function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
		// Enter sends with a keyboard; on phones the Send button does, and Enter is a new line.
		if (
			e.key === "Enter" &&
			!e.shiftKey &&
			!e.nativeEvent.isComposing &&
			window.matchMedia("(pointer: fine)").matches
		) {
			e.preventDefault();
			void send();
		}
	}

	const left = CHAT_MESSAGE_MAX - body.length;
	return (
		<form onSubmit={(e) => void send(e)} className="space-y-2 border-t border-line p-2 sm:p-3">
			<ErrorNote error={error} />
			{item && (
				<div className="flex items-center gap-2 text-sm">
					<span className="text-muted">Sharing</span>
					<span className="font-semibold">{itemLabel(item)}</span>
					<button
						type="button"
						onClick={() => setItem(null)}
						aria-label={`Don't share ${itemLabel(item)}`}
						className="rounded px-1.5 text-muted hover:text-white"
					>
						✕
					</button>
				</div>
			)}
			<div className="flex items-end gap-2">
				<button
					type="button"
					onClick={() => setPicking(true)}
					aria-label="Share a movie or season"
					title="Share a movie or season"
					className="grid size-10 shrink-0 place-items-center rounded-lg border border-line text-lg hover:border-zinc-500"
				>
					<span aria-hidden>🎬</span>
				</button>
				{spoilers && (
					<button
						type="button"
						aria-pressed={spoiler}
						onPointerDown={keepTyping}
						onClick={() => setSpoiler((s) => !s)}
						aria-label="Spoiler"
						title="Blur this message until people tap it"
						className={`flex h-10 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold ${spoiler ? "border-gold bg-gold/15 text-gold" : "border-line text-muted hover:text-white"}`}
					>
						<span aria-hidden className="text-lg">
							🙈
						</span>
						<span aria-hidden className="hidden sm:inline">
							Spoiler
						</span>
					</button>
				)}
				<label className="sr-only" htmlFor={`chat-${thread.thread}`}>
					Message
				</label>
				<textarea
					id={`chat-${thread.thread}`}
					ref={box}
					rows={1}
					value={body}
					maxLength={CHAT_MESSAGE_MAX}
					onChange={(e) => setBody(e.target.value)}
					onKeyDown={onKey}
					placeholder={placeholder}
					className="min-h-10 min-w-0 flex-1 resize-none rounded-lg border border-line bg-ink px-3 py-2 text-[0.9375rem] placeholder:text-zinc-500 focus:border-gold"
				/>
				<button
					type="submit"
					onPointerDown={keepTyping}
					disabled={!canSend}
					className="h-10 shrink-0 rounded-lg bg-hero px-4 text-sm font-semibold text-white hover:bg-hero-dark disabled:opacity-50"
				>
					Send
				</button>
			</div>
			{spoilers && spoiler && (
				<p className="text-xs text-gold">Spoiler: blurred until people tap it.</p>
			)}
			{left < 100 && (
				<p className="text-right text-xs text-muted" aria-live="polite">
					{left} characters left
				</p>
			)}
			{picking && (
				<ItemPicker
					title="Share a pick"
					members={members}
					onPick={(picked) => {
						setItem(picked);
						setPicking(false);
						box.current?.focus();
					}}
					onClose={() => setPicking(false)}
				/>
			)}
		</form>
	);
}

/** Messages in order, oldest first, with live ones merged in by id. */
function merge(current: Array<ChatMessage>, incoming: Array<ChatMessage>): Array<ChatMessage> {
	const byId = new Map(current.map((m) => [m.id, m]));
	for (const m of incoming) {
		byId.set(m.id, m);
	}
	return [...byId.values()].sort((a, b) => a.id - b.id);
}

export function ChatThread({
	chatRef,
	placeholder = "Message the crew",
	empty,
	header,
	className = "",
}: {
	chatRef: string;
	placeholder?: string;
	empty?: ReactNode;
	// Shown above the messages once the thread loads.
	header?: (view: ChatThreadView, setFollowing: (on: boolean) => void) => ReactNode;
	className?: string;
}) {
	const { me } = useAuth();
	const live = useChatLive();
	const [view, setView] = useState<ChatThreadView | null>(null);
	const [messages, setMessages] = useState<Array<ChatMessage>>([]);
	const [hasMore, setHasMore] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [loadingOlder, setLoadingOlder] = useState(false);
	const [revealed, setRevealed] = useState<ReadonlySet<number>>(new Set());
	const [menu, setMenu] = useState<ChatMessage | null>(null);
	const [editing, setEditing] = useState<number | null>(null);
	const scroller = useRef<HTMLDivElement>(null);
	const pinned = useRef(true);
	const keepFrom = useRef<number | null>(null);
	const readUpTo = useRef(0);

	// Loads the newest page, and again after each reconnect to catch up on anything missed.
	const { epoch } = live;
	useEffect(() => {
		let cancelled = false;
		api<ChatThreadView>("GET", `/chat/threads/${chatRef}`)
			.then((next) => {
				if (cancelled) {
					return;
				}
				setView(next);
				setMessages((current) => merge(current, next.messages));
				setHasMore((had) => had || next.hasMore);
				setError(null);
				readUpTo.current = Math.max(readUpTo.current, next.lastReadId);
			})
			.catch((error_: unknown) => {
				if (!cancelled) {
					setError(errorText(error_, "Couldn't load the chat"));
				}
			});
		return () => {
			cancelled = true;
		};
	}, [chatRef, epoch]);

	// Live messages for this thread.
	const thread = view?.thread ?? null;
	useEffect(() => {
		if (thread === null) {
			return;
		}
		return live.subscribe((event) => {
			if (
				(event.type === "message" || event.type === "update") &&
				event.message.thread === thread
			) {
				setMessages((current) =>
					event.type === "update" && !current.some((m) => m.id === event.message.id)
						? current
						: merge(current, [event.message]),
				);
			}
		});
	}, [live, thread]);

	// Keep the newest message in view unless the reader has scrolled up; keep their place when
	// older messages load above.
	useLayoutEffect(() => {
		const el = scroller.current;
		if (!el) {
			return;
		}
		if (keepFrom.current !== null) {
			el.scrollTop = el.scrollHeight - keepFrom.current;
			keepFrom.current = null;
		} else if (pinned.current) {
			el.scrollTop = el.scrollHeight;
		}
	}, [messages, view]);

	// Mark what's on screen as read.
	const newest = messages.at(-1)?.id ?? 0;
	const { refresh } = live;
	useEffect(() => {
		if (!view || newest <= readUpTo.current || document.visibilityState !== "visible") {
			return;
		}
		const t = setTimeout(() => {
			readUpTo.current = newest;
			api("POST", `/chat/threads/${view.ref}/read`, { lastId: newest })
				.then(refresh)
				.catch(() => {});
		}, 400);
		return () => clearTimeout(t);
	}, [view, newest, refresh]);

	async function older() {
		const first = messages[0];
		if (!first || !view) {
			return;
		}
		setLoadingOlder(true);
		try {
			const page = await api<ChatThreadView>("GET", `/chat/threads/${view.ref}?before=${first.id}`);
			keepFrom.current = scroller.current
				? scroller.current.scrollHeight - scroller.current.scrollTop
				: null;
			setMessages((current) => merge(current, page.messages));
			setHasMore(page.hasMore);
		} catch (error_) {
			setError(errorText(error_, "Couldn't load older messages"));
		} finally {
			setLoadingOlder(false);
		}
	}

	async function change(path: string, method: string, body?: unknown) {
		try {
			const { message } = await api<{ message: ChatMessage }>(method, path, body);
			setMessages((current) => merge(current, [message]));
		} catch (error_) {
			setError(errorText(error_, "Couldn't do that"));
		}
	}
	const react = (m: ChatMessage, emoji: string, on: boolean) =>
		void change(`/chat/messages/${m.id}/reactions`, "POST", { emoji, on });

	async function setFollowing(on: boolean) {
		if (!view) {
			return;
		}
		try {
			await api(on ? "PUT" : "DELETE", `/chat/threads/${view.ref}/follow`);
			setView({ ...view, following: on });
			refresh();
		} catch (error_) {
			setError(errorText(error_, "Couldn't change that"));
		}
	}

	if (!me) {
		return null;
	}
	const members = new Map((view?.members ?? []).map((m) => [m.id, m]));
	const blurFor = (m: ChatMessage): string | null => {
		if (m.userId === me.id) {
			return null;
		}
		if (view?.kind === "item" && !view.viewerWatched) {
			return "You haven't watched this yet.";
		}
		return m.spoiler ? "Marked as a spoiler." : null;
	};

	return (
		<div className={`flex min-h-0 flex-col ${className}`}>
			{view && header?.(view, (on) => void setFollowing(on))}
			<div
				ref={scroller}
				onScroll={(e) => {
					const el = e.currentTarget;
					pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < PIN_PX;
				}}
				className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-3 sm:px-3"
			>
				{/* Short conversations sit at the bottom, next to the box you type in. */}
				<div className="flex min-h-full flex-col justify-end">
					{!view && !error && <Spinner label="Loading messages" />}
					{hasMore && (
						<div className="mb-3 text-center">
							<button
								type="button"
								onClick={() => void older()}
								disabled={loadingOlder}
								className="rounded-lg border border-line px-3 py-1.5 text-sm text-muted hover:text-white disabled:opacity-50"
							>
								{loadingOlder ? "Loading…" : "Load earlier messages"}
							</button>
						</div>
					)}
					{view && messages.length === 0 && (
						<div className="grid flex-1 place-items-center px-4 text-center text-sm text-muted">
							{empty ?? "No messages yet. Say hi."}
						</div>
					)}
					<ol aria-label="Messages" className="space-y-0.5">
						{messages.map((m, i) => {
							const prev = messages[i - 1];
							const newDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt);
							const grouped =
								!newDay && prev?.userId === m.userId && m.createdAt - prev.createdAt < GROUP_MS;
							const author = members.get(m.userId);
							return (
								<li key={m.id}>
									{newDay && (
										<p className="my-3 flex items-center gap-3 text-xs text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">
											{dayLabel(m.createdAt)}
										</p>
									)}
									<article
										aria-label={`${author?.displayName ?? "Someone"}, ${timeLabel(m.createdAt)}`}
										className={`group relative flex gap-2.5 rounded-lg px-1.5 py-1 hover:bg-panel-2/50 ${grouped ? "" : "mt-2"}`}
									>
										<span aria-hidden className="w-8 shrink-0 text-center text-2xl leading-8">
											{grouped ? "" : (author?.emoji ?? "👤")}
										</span>
										<div className="min-w-0 flex-1">
											{!grouped && (
												<p className="flex items-baseline gap-2">
													<span className="text-sm font-semibold">
														{author?.displayName ?? "Someone"}
													</span>
													<time
														dateTime={new Date(m.createdAt).toISOString()}
														className="text-xs text-muted"
													>
														{timeLabel(m.createdAt)}
													</time>
												</p>
											)}
											{editing === m.id ? (
												<EditBox
													message={m}
													onCancel={() => setEditing(null)}
													onSave={async (body) => {
														const { message } = await api<{ message: ChatMessage }>(
															"PATCH",
															`/chat/messages/${m.id}`,
															{ body },
														);
														setMessages((current) => merge(current, [message]));
														setEditing(null);
													}}
												/>
											) : (
												<Body
													message={m}
													blurReason={blurFor(m)}
													revealed={revealed.has(m.id)}
													onReveal={() => setRevealed((r) => new Set(r).add(m.id))}
												/>
											)}
											<Reactions
												message={m}
												members={members}
												meId={me.id}
												onReact={(emoji, on) => react(m, emoji, on)}
											/>
										</div>
										{!m.deleted && (
											<button
												type="button"
												onClick={() => setMenu(m)}
												aria-label={`React or more, message from ${author?.displayName ?? "someone"} at ${timeLabel(m.createdAt)}`}
												className="h-8 shrink-0 self-start rounded-lg px-2 text-zinc-400 hover:bg-panel-2 hover:text-white focus-visible:opacity-100 pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100"
											>
												<span aria-hidden>⋯</span>
											</button>
										)}
									</article>
								</li>
							);
						})}
					</ol>
				</div>
			</div>
			<ErrorNote error={error} />
			{view && (
				<Composer
					thread={view}
					placeholder={placeholder}
					spoilers={view.kind !== "item"}
					members={view.members}
					onSent={(m) => {
						pinned.current = true;
						readUpTo.current = Math.max(readUpTo.current, m.id);
						setMessages((current) => merge(current, [m]));
						if (view.kind === "item" && !view.following) {
							setView({ ...view, following: true });
						}
					}}
				/>
			)}
			{menu && (
				<MessageSheet
					message={menu}
					mine={
						new Set(menu.reactions.filter((r) => r.userIds.includes(me.id)).map((r) => r.emoji))
					}
					canDelete={menu.userId === me.id || (me.role === "admin" && view?.kind !== "dm")}
					onReact={(emoji, on) => react(menu, emoji, on)}
					onEdit={menu.userId === me.id && menu.body ? () => setEditing(menu.id) : null}
					onDelete={() => void change(`/chat/messages/${menu.id}`, "DELETE")}
					onClose={() => setMenu(null)}
				/>
			)}
		</div>
	);
}
