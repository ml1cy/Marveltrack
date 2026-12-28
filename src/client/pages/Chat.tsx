import type { ReactNode } from "react";
import { Link, NavLink, useParams } from "react-router";
import type { ChatInbox, ChatThreadSummary, Member } from "../../shared/api.ts";
import { useAuth } from "../auth.tsx";
import { ChatThread } from "../chat/Thread.tsx";
import { useChatLive } from "../chat/live.tsx";
import { itemLabel } from "../components/items.tsx";
import { ErrorNote, Spinner, tabClass, tabsClass } from "../components/ui.tsx";
import { Poster, profilePath } from "../components/watch.tsx";
import { Avatar, StatusLine } from "../presence.tsx";

// Fill the screen between the app bars, so only the messages scroll.
const FULL =
	"h-[calc(100dvh-var(--bar-top)-var(--bar-bottom)-2.5rem)] min-h-80 lg:h-[calc(100dvh-5rem)]";

function Count({ n, label }: { n: number; label: string }) {
	if (n === 0) {
		return null;
	}
	return (
		<span className="min-w-5 rounded-full bg-hero px-1.5 text-center text-xs font-bold text-white">
			<span aria-hidden>{n > 99 ? "99+" : n}</span>
			<span className="sr-only">{`, ${n} ${label}`}</span>
		</span>
	);
}

/** The inbox, kept fresh by the live connection (the same copy the header badge counts). */
function useInbox() {
	const { inbox, inboxError } = useChatLive();
	return { inbox, error: inbox ? null : inboxError };
}

function ChatTabs({ inbox }: { inbox: ChatInbox | null }) {
	const dms = inbox?.dms.reduce((n, d) => n + d.unread, 0) ?? 0;
	const threads = inbox?.threads.reduce((n, t) => n + t.unread, 0) ?? 0;
	return (
		<nav aria-label="Chat" className={`${tabsClass} mb-3`}>
			<NavLink to="/chat" end className={tabClass}>
				Crew room <Count n={inbox?.crew?.unread ?? 0} label="unread" />
			</NavLink>
			<NavLink to="/chat/messages" className={tabClass}>
				Messages <Count n={dms} label="unread" />
			</NavLink>
			<NavLink to="/chat/threads" className={tabClass}>
				Discussions <Count n={threads} label="unread" />
			</NavLink>
		</nav>
	);
}

function Title({ children }: { children: string }) {
	return <h1 className="mb-2 font-display text-3xl tracking-wide uppercase">{children}</h1>;
}

/** /chat: everyone in one room. */
export function CrewRoomPage() {
	const { inbox } = useInbox();
	return (
		<div className={`flex flex-col ${FULL}`}>
			<Title>Chat</Title>
			<ChatTabs inbox={inbox} />
			<ChatThread
				chatRef="crew"
				className="flex-1 rounded-2xl border border-line bg-panel"
				empty="Nobody's said anything yet. Start the conversation: plan a night, share a pick, or argue about the best Spider-Man."
			/>
		</div>
	);
}

const LOADED = Date.now();

function Ago({ ms }: { ms: number }) {
	const d = new Date(ms);
	const sameDay = d.toDateString() === new Date(LOADED).toDateString();
	return (
		<time dateTime={d.toISOString()} className="shrink-0 text-xs text-muted">
			{sameDay
				? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
				: d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}
		</time>
	);
}

function lastLine(s: ChatThreadSummary, members: Map<number, Member>, meId: number): string {
	if (!s.last) {
		return "No messages yet";
	}
	// In a DM the other person's name is already the row's title.
	const who =
		s.last.userId === meId
			? "You: "
			: s.kind === "dm"
				? ""
				: `${members.get(s.last.userId)?.displayName ?? "Someone"}: `;
	if (s.last.preview === null) {
		return s.kind === "item" ? `${who}hidden until you've watched it` : `${who}spoiler`;
	}
	return `${who}${s.last.preview}`;
}

function ThreadRow({
	to,
	icon,
	name,
	summary,
	members,
	meId,
}: {
	to: string;
	icon: ReactNode;
	name: string;
	summary: ChatThreadSummary;
	members: Map<number, Member>;
	meId: number;
}) {
	return (
		<li>
			<Link
				to={to}
				className="flex items-center gap-3 rounded-xl border border-line bg-panel p-3 hover:border-zinc-500"
			>
				{icon}
				<span className="min-w-0 flex-1">
					<span className="flex items-baseline gap-2">
						<span
							className={`min-w-0 flex-1 truncate ${summary.unread ? "font-bold" : "font-semibold"}`}
						>
							{name}
						</span>
						{summary.last && <Ago ms={summary.last.createdAt} />}
					</span>
					<span
						className={`block truncate text-sm ${summary.unread ? "text-zinc-200" : "text-muted"}`}
					>
						{lastLine(summary, members, meId)}
					</span>
				</span>
				<Count n={summary.unread} label="unread" />
			</Link>
		</li>
	);
}

/** /chat/messages: your DMs, and who you could start one with. */
export function MessagesPage() {
	const { me } = useAuth();
	const { inbox, error } = useInbox();
	if (!me) {
		return null;
	}
	const members = new Map((inbox?.members ?? []).map((m) => [m.id, m]));
	const talking = new Set(inbox?.dms.map((d) => d.other?.id));
	const others = (inbox?.members ?? []).filter(
		(m) => m.id !== me.id && m.username && !talking.has(m.id),
	);
	return (
		<div>
			<Title>Chat</Title>
			<ChatTabs inbox={inbox} />
			<ErrorNote error={error} />
			{!inbox ? (
				!error && <Spinner />
			) : (
				<div className="space-y-5">
					{inbox.dms.length > 0 && (
						<ul className="space-y-2">
							{inbox.dms.map((d) =>
								d.other ? (
									<ThreadRow
										key={d.thread}
										to={`/chat/messages/${d.other.username ?? d.other.id}`}
										icon={
											<span className="flex w-10 justify-center">
												<Avatar id={d.other.id} emoji={d.other.emoji} className="text-3xl" />
											</span>
										}
										name={d.other.displayName}
										summary={d}
										members={members}
										meId={me.id}
									/>
								) : null,
							)}
						</ul>
					)}
					<section aria-labelledby="new-dm" className="space-y-2">
						<h2 id="new-dm" className="text-base font-semibold">
							{inbox.dms.length > 0 ? "Message someone else" : "Message someone"}
						</h2>
						{others.length === 0 ? (
							<p className="text-sm text-muted">
								{inbox.dms.length > 0
									? "You're talking to everyone who's joined."
									: "Nobody else has joined yet. Invite the crew from Admin."}
							</p>
						) : (
							<ul className="flex flex-wrap gap-2">
								{others.map((m) => (
									<li key={m.id}>
										<Link
											to={`/chat/messages/${m.username}`}
											className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-line bg-panel-2 py-1 pr-3 pl-1.5 text-sm font-semibold hover:border-zinc-500"
										>
											<Avatar id={m.id} emoji={m.emoji} dot="ring-panel-2" />
											{m.displayName}
										</Link>
									</li>
								))}
							</ul>
						)}
						<p className="text-sm text-muted">Only the two of you can see a direct message.</p>
					</section>
				</div>
			)}
		</div>
	);
}

/** /chat/messages/:user: one DM. */
export function DirectMessagePage() {
	const { user = "" } = useParams();
	const { me } = useAuth();
	const { inbox, error } = useInbox();
	const other = inbox?.members.find((m) => m.username === user || String(m.id) === user);
	return (
		<div className={`flex flex-col ${FULL}`}>
			<div className="mb-2 flex items-center gap-2">
				<Link
					to="/chat/messages"
					className="hidden rounded-lg px-2 py-1 text-muted hover:text-white lg:inline-block"
				>
					<span aria-hidden>←</span>
					<span className="sr-only">All messages</span>
				</Link>
				<h1 className="flex min-w-0 items-center gap-2 font-display text-3xl tracking-wide uppercase">
					{other && (
						<span aria-hidden className="font-sans text-2xl">
							{other.emoji}
						</span>
					)}
					<span className="truncate">{other ? other.displayName : "Message"}</span>
				</h1>
				{other && (
					<span className="ml-auto flex shrink-0 items-center gap-3 text-sm">
						<StatusLine id={other.id} />
						<Link to={profilePath(other)} className="text-gold underline">
							Profile
						</Link>
					</span>
				)}
			</div>
			<ErrorNote error={error} />
			{inbox && !other && <p className="text-muted">No member called “{user}”.</p>}
			{inbox && other && other.id === me?.id && (
				<p className="text-muted">That's you. Pick someone else from Messages.</p>
			)}
			{inbox && other && !other.username && (
				<p className="text-muted">
					{other.displayName} hasn't joined yet, so they can't read messages.
				</p>
			)}
			{other?.username && other.id !== me?.id && (
				<ChatThread
					key={other.id}
					chatRef={`dm:${other.id}`}
					placeholder={`Message ${other.displayName}`}
					className="flex-1 rounded-2xl border border-line bg-panel"
					empty={`This is the start of your messages with ${other.displayName}. Only the two of you can see them.`}
				/>
			)}
		</div>
	);
}

/** /chat/threads: discussions on movies and seasons, most recent first. */
export function DiscussionsPage() {
	const { me } = useAuth();
	const { inbox, error } = useInbox();
	if (!me) {
		return null;
	}
	const members = new Map((inbox?.members ?? []).map((m) => [m.id, m]));
	return (
		<div>
			<Title>Chat</Title>
			<ChatTabs inbox={inbox} />
			<ErrorNote error={error} />
			{!inbox ? (
				!error && <Spinner />
			) : inbox.threads.length === 0 ? (
				<p className="text-sm text-muted">
					No discussions yet. Every movie and season page has one: open something you've watched and
					say what you thought.
				</p>
			) : (
				<>
					<p className="mb-3 text-sm text-muted">
						Messages on things you haven't watched stay blurred. Ones you follow count toward
						unread.
					</p>
					<ul className="space-y-2">
						{inbox.threads.map((t) =>
							t.item ? (
								<ThreadRow
									key={t.thread}
									to={`/chat/t/${t.ref}`}
									icon={
										<Poster
											path={t.item.posterPath}
											name={itemLabel(t.item)}
											size="w92"
											className="w-10 shrink-0"
										/>
									}
									name={itemLabel(t.item)}
									summary={t}
									members={members}
									meId={me.id}
								/>
							) : null,
						)}
					</ul>
				</>
			)}
		</div>
	);
}

/** Follow / Following for an item thread. */
export function FollowButton({
	following,
	onChange,
}: {
	following: boolean;
	onChange: (on: boolean) => void;
}) {
	return (
		<button
			type="button"
			aria-pressed={following}
			onClick={() => onChange(!following)}
			title={following ? "New messages count toward unread" : "Count new messages toward unread"}
			className={`shrink-0 rounded-lg border px-3 py-1.5 text-sm font-semibold ${following ? "border-gold bg-gold/15 text-gold" : "border-line text-muted hover:text-white"}`}
		>
			{following ? "Following" : "Follow"}
		</button>
	);
}

/** The note above a discussion the viewer hasn't watched yet. */
export function UnwatchedNote({ name }: { name: string }) {
	return (
		<p className="border-b border-line bg-gold/10 px-3 py-2 text-xs text-gold">
			You haven't logged {name} yet, so messages are blurred. Tap one to read it anyway.
		</p>
	);
}

/** /chat/t/:ref: one movie's or season's discussion, full screen. */
export function ItemThreadPage() {
	const { ref = "" } = useParams();
	return (
		<div className={`flex flex-col ${FULL}`}>
			<ChatThread
				key={ref}
				chatRef={ref}
				placeholder="Say what you thought"
				className="flex-1 rounded-2xl border border-line bg-panel"
				empty="Nobody's talked about this yet. Say what you thought."
				header={(view, setFollowing) =>
					view.item && (
						<div className="border-b border-line">
							<div className="flex items-center gap-3 p-3">
								<Link
									to="/chat/threads"
									className="hidden rounded-lg px-1 text-muted hover:text-white lg:inline-block"
								>
									<span aria-hidden>←</span>
									<span className="sr-only">All discussions</span>
								</Link>
								<Poster
									path={view.item.posterPath}
									name={itemLabel(view.item)}
									size="w92"
									className="w-9 shrink-0"
								/>
								<div className="min-w-0 flex-1">
									<h1 className="truncate font-display text-2xl tracking-wide uppercase">
										{itemLabel(view.item)}
									</h1>
									<Link to={`/t/${view.item.slug}`} className="text-sm text-gold underline">
										Open the page
									</Link>
								</div>
								<FollowButton following={view.following} onChange={setFollowing} />
							</div>
							{!view.viewerWatched && <UnwatchedNote name={itemLabel(view.item)} />}
						</div>
					)
				}
			/>
		</div>
	);
}
