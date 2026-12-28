import { useState } from "react";
import type { FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import type {
	CreatedLink,
	GroupDetail,
	GroupMember,
	GroupsPage,
	Member,
} from "../../shared/api.ts";
import { GROUP_NAME_MAX } from "../../shared/api.ts";
import { api, send } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { DiscordSettingsPanel } from "../components/DiscordSettings.tsx";
import { formatDateTime, Sheet } from "../components/items.tsx";
import { Button, Card, ErrorNote, Heading, Pill, Spinner, inputClass } from "../components/ui.tsx";
import { profilePath } from "../components/watch.tsx";
import { useApi } from "../useApi.ts";
import { Avatar, StatusLine } from "../presence.tsx";

const message = (error: unknown, fallback: string) =>
	error instanceof Error ? error.message : fallback;

/** Runs an action with a busy flag and an error message. */
function useAction() {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const run = async (fn: () => Promise<void>, fallback = "Something went wrong") => {
		setBusy(true);
		setError(null);
		try {
			await fn();
		} catch (error_) {
			setError(message(error_, fallback));
		} finally {
			setBusy(false);
		}
	};
	return { busy, error, run };
}

// ---------- /groups ----------

export function GroupsListPage() {
	const { data, error, reload } = useApi<GroupsPage>("/groups");
	const { group: active, switchGroup, refreshGroups } = useAuth();
	const navigate = useNavigate();
	const answer = useAction();

	return (
		<div className="space-y-4">
			<Heading
				sub={
					<>
						Each group has its own queue, polls, parties, leaderboards and chat room. Your watches
						and ratings go with you everywhere.{" "}
						<Link to="/friends" className="text-gold underline">
							Friends
						</Link>
					</>
				}
			>
				Groups
			</Heading>
			<ErrorNote error={error ?? answer.error} />

			{data && data.requests.length > 0 && (
				<Card className="space-y-3">
					<h2 className="text-base font-semibold">Asked to join</h2>
					<ul className="space-y-2">
						{data.requests.map((r) => (
							<li
								key={r.group.id}
								className="flex flex-wrap items-center gap-3 rounded-xl border border-gold/40 bg-gold/5 p-3"
							>
								<span className="text-3xl" aria-hidden>
									{r.group.emoji}
								</span>
								<span className="mr-auto min-w-0">
									<span className="block font-semibold">{r.group.name}</span>
									<span className="text-sm text-muted">
										{r.invitedBy ? `${r.invitedBy.displayName} added you` : "You were added"} ·{" "}
										{r.group.members} {r.group.members === 1 ? "person" : "people"}
									</span>
								</span>
								<span className="flex gap-2">
									<Button
										disabled={answer.busy}
										onClick={() =>
											void answer.run(async () => {
												await send("POST", `/groups/${r.group.id}/accept`);
												await refreshGroups(r.group.id);
												reload();
											})
										}
									>
										Join
									</Button>
									<Button
										variant="ghost"
										disabled={answer.busy}
										onClick={() =>
											void answer.run(async () => {
												await send("POST", `/groups/${r.group.id}/decline`);
												reload();
											})
										}
									>
										No thanks
									</Button>
								</span>
							</li>
						))}
					</ul>
				</Card>
			)}

			{!data && !error && <Spinner />}
			{data && (
				<Card className="space-y-3">
					<h2 className="text-base font-semibold">Your groups</h2>
					{data.groups.length === 0 ? (
						<p className="text-sm text-muted">
							You're not in a group yet. Start one below, or ask a friend who runs one to add you.
						</p>
					) : (
						<ul className="space-y-2">
							{data.groups.map((g) => (
								<li key={g.id} className="flex items-center gap-3 rounded-xl bg-panel-2 p-3">
									<span className="text-3xl" aria-hidden>
										{g.emoji}
									</span>
									<Link to={`/groups/${g.id}`} className="mr-auto min-w-0 hover:underline">
										<span className="block truncate font-semibold">{g.name}</span>
										<span className="text-sm text-muted">
											{g.members} {g.members === 1 ? "person" : "people"}
											{g.role === "admin" ? " · you run it" : ""}
										</span>
									</Link>
									{active?.id === g.id ? (
										<Pill tone="gold">Showing</Pill>
									) : (
										<Button
											variant="ghost"
											onClick={() => {
												switchGroup(g.id);
												void navigate("/");
											}}
										>
											Switch to
										</Button>
									)}
								</li>
							))}
						</ul>
					)}
				</Card>
			)}

			<NewGroup
				onCreated={async (id) => {
					await refreshGroups(id);
					void navigate(`/groups/${id}`);
				}}
			/>
		</div>
	);
}

function NewGroup({ onCreated }: { onCreated: (id: number) => Promise<void> }) {
	const [name, setName] = useState("");
	const [emoji, setEmoji] = useState("🍿");
	const { busy, error, run } = useAction();

	function submit(e: FormEvent) {
		e.preventDefault();
		void run(async () => {
			const r = await api<{ id: number }>("POST", "/groups", {
				name,
				emoji: emoji.trim() || undefined,
			});
			setName("");
			await onCreated(r.id);
		}, "Couldn't start the group");
	}

	return (
		<Card>
			<form onSubmit={submit} className="space-y-3">
				<h2 className="text-base font-semibold">Start a group</h2>
				<p className="text-sm text-muted">
					You'll run it: invite people with a link, add friends, and set up its Discord channel.
				</p>
				<div className="flex gap-2">
					<label className="w-20 shrink-0">
						<span className="mb-1 block text-sm">Emoji</span>
						<input
							value={emoji}
							onChange={(e) => setEmoji(e.target.value)}
							className={`${inputClass} text-center text-xl`}
							maxLength={16}
						/>
					</label>
					<label className="min-w-0 flex-1">
						<span className="mb-1 block text-sm">Name</span>
						<input
							required
							value={name}
							onChange={(e) => setName(e.target.value)}
							maxLength={GROUP_NAME_MAX}
							placeholder="Movie night crew"
							className={inputClass}
						/>
					</label>
				</div>
				<ErrorNote error={error} />
				<Button type="submit" disabled={busy || !name.trim()}>
					{busy ? "Starting…" : "Start group"}
				</Button>
			</form>
		</Card>
	);
}

// ---------- /groups/:id ----------

export function GroupPage() {
	const { id = "" } = useParams();
	const { me, refreshGroups } = useAuth();
	const navigate = useNavigate();
	const { data, error, reload } = useApi<GroupDetail>(`/groups/${encodeURIComponent(id)}`);
	const act = useAction();

	if (error) {
		return (
			<div className="space-y-3">
				<Heading>Group</Heading>
				<ErrorNote error={error} />
				<Link to="/groups" className="text-sm text-gold underline">
					Back to your groups
				</Link>
			</div>
		);
	}
	if (!data || !me) {
		return <Spinner />;
	}
	const runs = data.role === "admin";
	const admins = data.members.filter((m) => m.groupRole === "admin").length;

	const leave = () =>
		void act.run(async () => {
			const last = data.members.length === 1;
			const ok = window.confirm(
				last
					? `You're the last one in ${data.group.name}. Leaving deletes it, with its queue, polls, parties and chat.`
					: `Leave ${data.group.name}? You can come back with a new invite.`,
			);
			if (!ok) {
				return;
			}
			await send("POST", `/groups/${data.group.id}/leave`);
			await refreshGroups();
			void navigate("/groups");
		});

	return (
		<div className="space-y-4">
			<Heading
				sub={
					<>
						{data.members.length} {data.members.length === 1 ? "person" : "people"} ·{" "}
						<Link to="/groups" className="text-gold underline">
							All groups
						</Link>
					</>
				}
			>
				<span aria-hidden>{data.group.emoji} </span>
				{data.group.name}
			</Heading>
			<ErrorNote error={act.error} />

			<Card className="space-y-3">
				<h2 className="text-base font-semibold">People</h2>
				<ul className="divide-y divide-line">
					{data.members.map((m) => (
						<MemberRow
							key={m.id}
							member={m}
							me={me.id}
							runs={runs}
							lastAdmin={m.groupRole === "admin" && admins === 1}
							busy={act.busy}
							onRole={(role) =>
								void act.run(async () => {
									await send("PATCH", `/groups/${data.group.id}/members/${m.id}`, { role });
									reload();
								})
							}
							onRemove={() =>
								void act.run(async () => {
									if (!window.confirm(`Remove ${m.displayName} from ${data.group.name}?`)) {
										return;
									}
									await send("DELETE", `/groups/${data.group.id}/members/${m.id}`);
									reload();
								})
							}
						/>
					))}
				</ul>
				{runs && data.pending.length > 0 && (
					<div className="space-y-2">
						<h3 className="text-sm font-semibold">Waiting for them to accept</h3>
						<ul className="flex flex-wrap gap-2">
							{data.pending.map((p) => (
								<li
									key={p.id}
									className="flex items-center gap-2 rounded-full border border-line py-1 pr-1 pl-3 text-sm"
								>
									<span aria-hidden>{p.emoji}</span>
									{p.displayName}
									<button
										type="button"
										aria-label={`Cancel the request to ${p.displayName}`}
										className="grid size-7 place-items-center rounded-full text-muted hover:bg-panel-2 hover:text-white"
										onClick={() =>
											void act.run(async () => {
												await send("DELETE", `/groups/${data.group.id}/requests/${p.id}`);
												reload();
											})
										}
									>
										✕
									</button>
								</li>
							))}
						</ul>
					</div>
				)}
			</Card>

			{runs && (
				<>
					<AddPeople detail={data} onChanged={reload} />
					<GroupSettings detail={data} onChanged={reload} />
					<section className="space-y-3">
						<div>
							<h2 className="text-base font-semibold">Discord</h2>
							<p className="text-sm text-muted">Post this group's activity to a Discord channel.</p>
						</div>
						<DiscordSettingsPanel groupId={data.group.id} />
					</section>
				</>
			)}

			{data.member && (
				<Card className="space-y-2">
					<h2 className="text-base font-semibold">Leave</h2>
					<p className="text-sm text-muted">
						{runs && admins === 1 && data.members.length > 1
							? "You're the only admin. Make someone else an admin first."
							: "Your watches, ratings and tier lists stay with you."}
					</p>
					<Button
						variant="danger"
						disabled={act.busy || (runs && admins === 1 && data.members.length > 1)}
						onClick={leave}
					>
						Leave {data.group.name}
					</Button>
				</Card>
			)}
		</div>
	);
}

function MemberRow({
	member: m,
	me,
	runs,
	lastAdmin,
	busy,
	onRole,
	onRemove,
}: {
	member: GroupMember;
	me: number;
	runs: boolean;
	lastAdmin: boolean;
	busy: boolean;
	onRole: (role: "admin" | "member") => void;
	onRemove: () => void;
}) {
	const [open, setOpen] = useState(false);
	return (
		<li className="flex items-center gap-3 py-2">
			<Avatar id={m.id} emoji={m.emoji} />
			<Link to={profilePath(m)} className="mr-auto min-w-0 hover:underline">
				<span className="block truncate font-medium">
					{m.displayName}
					{m.id === me ? " (you)" : ""}
				</span>
				<span className="flex flex-wrap gap-x-2 text-sm text-muted">
					{m.username && <span>@{m.username}</span>}
					{m.id !== me && <StatusLine id={m.id} />}
				</span>
			</Link>
			{m.groupRole === "admin" && <Pill tone="gold">Admin</Pill>}
			{runs && (
				<button
					type="button"
					aria-label={`Options for ${m.displayName}`}
					onClick={() => setOpen(true)}
					className="grid size-10 place-items-center rounded-lg text-muted hover:bg-panel-2 hover:text-white"
				>
					⋯
				</button>
			)}
			{open && (
				<Sheet title={m.displayName} onClose={() => setOpen(false)}>
					{m.groupRole === "admin" ? (
						<Button
							variant="ghost"
							className="w-full"
							disabled={busy || lastAdmin}
							onClick={() => {
								setOpen(false);
								onRole("member");
							}}
						>
							{lastAdmin ? "The only admin can't step down" : "Make a member"}
						</Button>
					) : (
						<Button
							variant="ghost"
							className="w-full"
							disabled={busy}
							onClick={() => {
								setOpen(false);
								onRole("admin");
							}}
						>
							Make an admin
						</Button>
					)}
					{m.id !== me && (
						<Button
							variant="danger"
							className="w-full"
							disabled={busy}
							onClick={() => {
								setOpen(false);
								onRemove();
							}}
						>
							Remove from the group
						</Button>
					)}
				</Sheet>
			)}
		</li>
	);
}

function AddPeople({ detail, onChanged }: { detail: GroupDetail; onChanged: () => void }) {
	const [link, setLink] = useState<CreatedLink | null>(null);
	const [copied, setCopied] = useState(false);
	const { busy, error, run } = useAction();
	const groupId = detail.group.id;

	const makeLink = () =>
		void run(async () => {
			setCopied(false);
			setLink(await api<CreatedLink>("POST", `/groups/${groupId}/invites`, {}));
			onChanged();
		}, "Couldn't make a link");

	const ask = (friend: Member) =>
		void run(async () => {
			await send("POST", `/groups/${groupId}/requests`, { userId: friend.id });
			onChanged();
		});

	return (
		<Card className="space-y-4">
			<h2 className="text-base font-semibold">Add people</h2>
			<div className="space-y-2">
				<h3 className="text-sm font-semibold">Friends</h3>
				{detail.friendsToAdd.length === 0 ? (
					<p className="text-sm text-muted">
						Friends who aren't in the group show up here.{" "}
						<Link to="/friends" className="text-gold underline">
							Add friends
						</Link>
					</p>
				) : (
					<ul className="flex flex-wrap gap-2">
						{detail.friendsToAdd.map((f) => (
							<li key={f.id}>
								<button
									type="button"
									disabled={busy}
									onClick={() => ask(f)}
									className="flex min-h-10 items-center gap-2 rounded-full border border-line bg-panel-2 px-3 text-sm hover:border-zinc-500 disabled:opacity-50"
								>
									<span aria-hidden>{f.emoji}</span>
									Add {f.displayName}
								</button>
							</li>
						))}
					</ul>
				)}
				<p className="text-xs text-muted">They'll get a request to accept.</p>
			</div>
			<div className="space-y-2">
				<h3 className="text-sm font-semibold">Invite link</h3>
				<p className="text-sm text-muted">
					For anyone else. Each link works once and lasts 7 days. New people pick a username and
					password; people already on the site just join.
				</p>
				{link && (
					<div className="flex gap-2">
						<input
							readOnly
							aria-label="Invite link"
							value={link.link}
							onFocus={(e) => e.currentTarget.select()}
							className={`${inputClass} font-mono text-xs`}
						/>
						<Button
							variant="ghost"
							onClick={() =>
								void navigator.clipboard
									.writeText(link.link)
									.then(() => setCopied(true))
									.catch(() => setCopied(false))
							}
						>
							{copied ? "Copied" : "Copy"}
						</Button>
					</div>
				)}
				<Button onClick={makeLink} disabled={busy}>
					{link ? "Make another link" : "Make an invite link"}
				</Button>
				{detail.invites.length > 0 && (
					<ul className="space-y-1 text-sm">
						{detail.invites.map((inv) => (
							<li key={inv.id} className="flex items-center gap-2">
								<span className="mr-auto text-muted">
									Unused link · expires {formatDateTime(inv.expiresAt)}
								</span>
								<button
									type="button"
									className="min-h-10 rounded-lg px-2 text-hero-light hover:bg-hero/10"
									onClick={() =>
										void run(async () => {
											await send("POST", `/groups/${groupId}/invites/${inv.id}/revoke`);
											onChanged();
										})
									}
								>
									Cancel link
								</button>
							</li>
						))}
					</ul>
				)}
			</div>
			<ErrorNote error={error} />
		</Card>
	);
}

function GroupSettings({ detail, onChanged }: { detail: GroupDetail; onChanged: () => void }) {
	const { refreshGroups } = useAuth();
	const navigate = useNavigate();
	const [name, setName] = useState(detail.group.name);
	const [emoji, setEmoji] = useState(detail.group.emoji);
	const { busy, error, run } = useAction();
	const [saved, setSaved] = useState(false);
	const groupId = detail.group.id;

	function submit(e: FormEvent) {
		e.preventDefault();
		setSaved(false);
		void run(async () => {
			await send("PATCH", `/groups/${groupId}`, { name, emoji });
			await refreshGroups();
			setSaved(true);
			onChanged();
		}, "Couldn't save");
	}

	return (
		<Card>
			<form onSubmit={submit} className="space-y-3">
				<h2 className="text-base font-semibold">Name and emoji</h2>
				<div className="flex gap-2">
					<label className="w-20 shrink-0">
						<span className="mb-1 block text-sm">Emoji</span>
						<input
							value={emoji}
							onChange={(e) => setEmoji(e.target.value)}
							className={`${inputClass} text-center text-xl`}
							maxLength={16}
						/>
					</label>
					<label className="min-w-0 flex-1">
						<span className="mb-1 block text-sm">Name</span>
						<input
							required
							value={name}
							onChange={(e) => setName(e.target.value)}
							maxLength={GROUP_NAME_MAX}
							className={inputClass}
						/>
					</label>
				</div>
				<ErrorNote error={error} />
				{saved && (
					<p role="status" className="text-sm text-emerald-300">
						Saved.
					</p>
				)}
				<div className="flex flex-wrap gap-2">
					<Button type="submit" disabled={busy || !name.trim()}>
						Save
					</Button>
					<Button
						variant="danger"
						disabled={busy}
						onClick={() =>
							void run(async () => {
								if (
									!window.confirm(
										`Delete ${detail.group.name}? Its queue, polls, parties, quiz games and chat go with it. Everyone's watches and ratings stay.`,
									)
								) {
									return;
								}
								await send("DELETE", `/groups/${groupId}`);
								await refreshGroups();
								void navigate("/groups");
							})
						}
					>
						Delete group
					</Button>
				</div>
			</form>
		</Card>
	);
}
