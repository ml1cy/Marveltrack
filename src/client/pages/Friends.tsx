import { useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router";
import type { FoundPerson, Friend, FriendRelation, FriendsPage } from "../../shared/api.ts";
import { api, send } from "../api.ts";
import { ActivityFeed } from "../components/activity.tsx";
import { Button, Card, ErrorNote, Heading, Spinner, inputClass } from "../components/ui.tsx";
import { profilePath } from "../components/watch.tsx";
import { useApi } from "../useApi.ts";
import { Avatar, StatusLine } from "../presence.tsx";

const RELATION_NOTE: Record<FriendRelation, string> = {
	self: "That's you.",
	friend: "You're already friends.",
	outgoing: "Request sent. Waiting for them to accept.",
	incoming: "They asked to be your friend. Accept below.",
	none: "",
};

export function FriendsPage() {
	const { data, error, reload } = useApi<FriendsPage>("/friends");
	const [busy, setBusy] = useState(false);
	const [actionError, setActionError] = useState<string | null>(null);

	async function act(fn: () => Promise<void>) {
		setBusy(true);
		setActionError(null);
		try {
			await fn();
			reload();
		} catch (error_) {
			setActionError(error_ instanceof Error ? error_.message : "Something went wrong");
		} finally {
			setBusy(false);
		}
	}

	return (
		<div className="space-y-4">
			<Heading
				sub={
					<>
						Friends see each other's profiles, watches, ratings and tier lists, can message each
						other, and can add each other to groups. Nobody else can.{" "}
						<Link to="/groups" className="text-gold underline">
							Groups
						</Link>
					</>
				}
			>
				Friends
			</Heading>
			<ErrorNote error={error ?? actionError} />

			<FindPerson onChanged={reload} />

			{data && data.incoming.length > 0 && (
				<Card className="space-y-3">
					<h2 className="text-base font-semibold">Friend requests</h2>
					<ul className="space-y-2">
						{data.incoming.map((f) => (
							<li
								key={f.id}
								className="flex flex-wrap items-center gap-3 rounded-xl border border-gold/40 bg-gold/5 p-3"
							>
								<Person person={f} />
								<span className="flex gap-2">
									<Button
										disabled={busy}
										onClick={() => void act(() => send("POST", `/friends/${f.id}/accept`))}
									>
										Accept
									</Button>
									<Button
										variant="ghost"
										disabled={busy}
										onClick={() => void act(() => send("DELETE", `/friends/${f.id}`))}
									>
										Decline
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
					<h2 className="text-base font-semibold">Your friends</h2>
					{data.friends.length === 0 ? (
						<p className="text-sm text-muted">
							No friends yet. Find people by their exact username above.
						</p>
					) : (
						<ul className="divide-y divide-line">
							{data.friends.map((f) => (
								<li key={f.id} className="flex items-center gap-3 py-2">
									<Link
										to={profilePath(f)}
										className="mr-auto flex min-w-0 items-center gap-3 hover:underline"
									>
										<Person person={f} />
									</Link>
									<Link
										to={`/chat/messages/${f.username ?? f.id}`}
										className="inline-flex min-h-10 items-center rounded-lg border border-line bg-panel-2 px-3 text-sm font-semibold hover:border-zinc-500"
									>
										Message
									</Link>
									<button
										type="button"
										disabled={busy}
										aria-label={`Unfriend ${f.displayName}`}
										title="Unfriend"
										onClick={() => {
											if (window.confirm(`Unfriend ${f.displayName}?`)) {
												void act(() => send("DELETE", `/friends/${f.id}`));
											}
										}}
										className="grid size-10 place-items-center rounded-lg text-muted hover:bg-panel-2 hover:text-white"
									>
										✕
									</button>
								</li>
							))}
						</ul>
					)}
					{data.outgoing.length > 0 && (
						<div className="space-y-2 border-t border-line pt-3">
							<h3 className="text-sm font-semibold">Waiting for them to accept</h3>
							<ul className="flex flex-wrap gap-2">
								{data.outgoing.map((f) => (
									<li
										key={f.id}
										className="flex items-center gap-2 rounded-full border border-line py-1 pr-1 pl-3 text-sm"
									>
										<span aria-hidden>{f.emoji}</span>@{f.username}
										<button
											type="button"
											disabled={busy}
											aria-label={`Cancel the request to ${f.username ?? f.displayName}`}
											onClick={() => void act(() => send("DELETE", `/friends/${f.id}`))}
											className="grid size-7 place-items-center rounded-full text-muted hover:bg-panel-2 hover:text-white"
										>
											✕
										</button>
									</li>
								))}
							</ul>
						</div>
					)}
				</Card>
			)}

			<Card className="space-y-3">
				<h2 className="text-base font-semibold">What friends are up to</h2>
				<ActivityFeed scope="friends" limit={20} paged />
			</Card>
		</div>
	);
}

function Person({ person }: { person: Friend }) {
	return (
		<span className="flex min-w-0 items-center gap-3">
			<Avatar id={person.id} emoji={person.emoji} />
			<span className="min-w-0">
				<span className="block truncate font-medium">{person.displayName}</span>
				<span className="flex flex-wrap gap-x-2 text-sm text-muted">
					{person.username && <span>@{person.username}</span>}
					<StatusLine id={person.id} />
				</span>
			</span>
		</span>
	);
}

function FindPerson({ onChanged }: { onChanged: () => void }) {
	const [username, setUsername] = useState("");
	const [found, setFound] = useState<FoundPerson | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function find(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		setError(null);
		try {
			setFound(
				await api<FoundPerson>(
					"GET",
					`/friends/find?username=${encodeURIComponent(username.trim().replace(/^@/, ""))}`,
				),
			);
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "Couldn't search");
		} finally {
			setBusy(false);
		}
	}

	async function ask() {
		if (!found?.person) {
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const r = await api<{ relation: FriendRelation }>("POST", "/friends/requests", {
				username: found.person.username,
			});
			setFound({ ...found, relation: r.relation });
			onChanged();
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "Couldn't send the request");
		} finally {
			setBusy(false);
		}
	}

	return (
		<Card>
			<form onSubmit={find} className="space-y-3">
				<h2 className="text-base font-semibold">Add a friend</h2>
				<div className="flex gap-2">
					<label className="sr-only" htmlFor="friend-username">
						Their username
					</label>
					<input
						id="friend-username"
						value={username}
						onChange={(e) => {
							setUsername(e.target.value);
							setFound(null);
						}}
						placeholder="Their exact username"
						autoCapitalize="none"
						autoCorrect="off"
						spellCheck={false}
						className={inputClass}
					/>
					<Button type="submit" variant="ghost" disabled={busy || !username.trim()}>
						Find
					</Button>
				</div>
				{found && !found.person && (
					<p role="status" className="text-sm text-muted">
						Nobody has that username. Check the spelling with them.
					</p>
				)}
				{found?.person && (
					<div
						role="status"
						className="flex flex-wrap items-center gap-3 rounded-xl bg-panel-2 p-3"
					>
						<span className="text-3xl" aria-hidden>
							{found.person.emoji}
						</span>
						<span className="mr-auto min-w-0">
							<span className="block font-semibold">{found.person.displayName}</span>
							<span className="text-sm text-muted">
								@{found.person.username}
								{RELATION_NOTE[found.relation] ? ` · ${RELATION_NOTE[found.relation]}` : ""}
							</span>
						</span>
						{(found.relation === "none" || found.relation === "incoming") && (
							<Button onClick={() => void ask()} disabled={busy}>
								{found.relation === "incoming" ? "Accept" : "Send friend request"}
							</Button>
						)}
					</div>
				)}
				<ErrorNote error={error} />
			</form>
		</Card>
	);
}
