import { useEffect, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import type { CatalogItem, Member, Parties, Party, RsvpStatus } from "../../shared/api.ts";
import { api, send } from "../api.ts";
import { useAuth } from "../auth.tsx";
import {
	ItemPicker,
	ItemRow,
	Sheet,
	formatDateTime,
	fromLocalInput,
	fromNow,
	itemKey,
	itemLabel,
	localDate,
	toLocalInput,
} from "../components/items.tsx";
import { Button, Card, ErrorNote, Heading, Pill, Spinner, inputClass } from "../components/ui.tsx";
import { Poster, formatDate, localToday } from "../components/watch.tsx";
import { useApi } from "../useApi.ts";

const RSVP_LABEL: Record<RsvpStatus, string> = {
	going: "Going",
	maybe: "Maybe",
	no: "Can't make it",
	attended: "Attended",
};
const RSVP_ICON: Record<RsvpStatus, string> = {
	going: "✅",
	maybe: "🤔",
	no: "❌",
	attended: "🍿",
};
const CHOICES = ["going", "maybe", "no"] as const;
const BUTTON_LABEL = { going: "Going", maybe: "Maybe", no: "Can't" } as const;
// Matches the server: wrap-up opens 3 hours before the start.
const EARLY_WRAP_MS = 3 * 3_600_000;

/** Tonight at 8pm, or tomorrow at 8pm if it's already evening. */
function defaultTime(now = new Date()): number {
	const d = new Date(now);
	if (d.getHours() >= 18) {
		d.setDate(d.getDate() + 1);
	}
	d.setHours(20, 0, 0, 0);
	return d.getTime();
}

export function PartiesPage() {
	const { data, error, reload } = useApi<Parties>("/parties");
	const [params, setParams] = useSearchParams();
	const { hash } = useLocation();
	const planning = params.has("new");
	const pollId = Number(params.get("poll")) || null;

	useEffect(() => {
		if (data && hash) {
			document.getElementById(hash.slice(1))?.scrollIntoView({ block: "center" });
		}
	}, [data, hash]);

	return (
		<div className="space-y-4">
			<Heading sub="Plan a watch, RSVP, and log it for everyone who came.">Watch parties</Heading>
			<ErrorNote error={error} />
			{!data && !error && <Spinner />}
			{data && (
				<>
					{planning ? (
						<PartyForm
							members={data.members}
							initialKey={params.get("new") || null}
							pollId={pollId}
							onDone={(saved) => {
								setParams({}, { replace: true });
								if (saved) {
									reload();
								}
							}}
						/>
					) : (
						<Button onClick={() => setParams({ new: "" }, { replace: true })}>
							🍿 Plan a party
						</Button>
					)}

					<section className="space-y-3">
						<h2 className="text-sm font-semibold tracking-wide text-muted uppercase">Upcoming</h2>
						{data.upcoming.length === 0 ? (
							<Card className="text-center text-sm text-muted">
								Nothing planned.{" "}
								<Link to="/lists" className="text-gold underline">
									Pick something from the queue
								</Link>
								.
							</Card>
						) : (
							data.upcoming.map((p) => (
								<PartyCard key={p.id} party={p} members={data.members} onChanged={reload} />
							))
						)}
					</section>

					{data.past.length > 0 && (
						<section className="space-y-3">
							<h2 className="text-sm font-semibold tracking-wide text-muted uppercase">Past</h2>
							{data.past.map((p) => (
								<PartyCard key={p.id} party={p} members={data.members} onChanged={reload} />
							))}
						</section>
					)}
				</>
			)}
		</div>
	);
}

function PartyForm({
	members,
	initialKey,
	pollId,
	party,
	onDone,
}: {
	members: Array<Member>;
	initialKey?: string | null;
	pollId?: number | null;
	// Editing an existing party (its title can't change).
	party?: Party;
	onDone: (saved: boolean) => void;
}) {
	const { data } = useApi<{ items: Array<CatalogItem> }>(party ? null : "/items");
	const [picked, setPicked] = useState<CatalogItem | null>(null);
	const [picking, setPicking] = useState(false);
	const [when, setWhen] = useState(() => toLocalInput(party?.scheduledAt ?? defaultTime()));
	const [location, setLocation] = useState(party?.location ?? "");
	const [notes, setNotes] = useState(party?.notes ?? "");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const item = party?.item ?? picked ?? data?.items.find((i) => itemKey(i) === initialKey) ?? null;

	async function submit() {
		const scheduledAt = fromLocalInput(when);
		if (!item || scheduledAt === null) {
			setError("Pick what to watch and when");
			return;
		}
		setBusy(true);
		setError(null);
		const fields = { scheduledAt, location: location.trim() || null, notes: notes.trim() || null };
		try {
			await (party
				? api("PATCH", `/parties/${party.id}`, fields)
				: api("POST", "/parties", {
						targetType: item.targetType,
						targetId: item.targetId,
						pollId: pollId ?? null,
						...fields,
					}));
			onDone(true);
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "Couldn't save the party");
			setBusy(false);
		}
	}

	return (
		<Card className="space-y-4">
			<h2 className="font-display text-2xl tracking-wide uppercase">
				{party ? "Edit party" : "Plan a party"}
			</h2>
			<div className="space-y-1">
				<p className="text-sm font-medium">Watching</p>
				{item ? (
					<div className="rounded-lg bg-panel-2 p-1.5">
						<ItemRow item={item} members={members} link={false}>
							{!party && (
								<Button variant="ghost" onClick={() => setPicking(true)}>
									Change
								</Button>
							)}
						</ItemRow>
					</div>
				) : initialKey && !data ? (
					<Spinner />
				) : (
					<Button variant="ghost" onClick={() => setPicking(true)}>
						＋ Pick a movie or season
					</Button>
				)}
			</div>
			<div className="grid gap-3 sm:grid-cols-2">
				<div className="space-y-1">
					<label htmlFor="party-when" className="text-sm font-medium">
						When
					</label>
					<input
						id="party-when"
						type="datetime-local"
						value={when}
						onChange={(e) => setWhen(e.target.value)}
						className={inputClass}
					/>
				</div>
				<div className="space-y-1">
					<label htmlFor="party-where" className="text-sm font-medium">
						Where <span className="text-muted">(optional)</span>
					</label>
					<input
						id="party-where"
						value={location}
						maxLength={120}
						onChange={(e) => setLocation(e.target.value)}
						placeholder="Chuck's place, Discord, the cinema…"
						className={inputClass}
					/>
				</div>
			</div>
			<div className="space-y-1">
				<label htmlFor="party-notes" className="text-sm font-medium">
					Notes <span className="text-muted">(optional)</span>
				</label>
				<textarea
					id="party-notes"
					value={notes}
					maxLength={1000}
					rows={2}
					onChange={(e) => setNotes(e.target.value)}
					placeholder="Bring snacks"
					className={`${inputClass} py-2`}
				/>
			</div>
			<ErrorNote error={error} />
			<div className="flex gap-2">
				<Button onClick={submit} disabled={busy || !item}>
					{party ? "Save" : "Schedule it"}
				</Button>
				<Button variant="ghost" onClick={() => onDone(false)}>
					Cancel
				</Button>
			</div>
			{picking && (
				<ItemPicker
					title="What are you watching?"
					members={members}
					onClose={() => setPicking(false)}
					onPick={(i) => {
						setPicked(i);
						setPicking(false);
					}}
				/>
			)}
		</Card>
	);
}

function PartyCard({
	party,
	members,
	onChanged,
}: {
	party: Party;
	members: Array<Member>;
	onChanged: () => void;
}) {
	const { me } = useAuth();
	const [editing, setEditing] = useState(false);
	const [completing, setCompleting] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const host = members.find((m) => m.id === party.hostId);
	const byId = new Map(members.map((m) => [m.id, m]));
	const planned = party.status === "planned";
	const [now] = useState(() => Date.now());
	const started = party.scheduledAt <= now;
	const canWrap = now >= party.scheduledAt - EARLY_WRAP_MS;

	async function run(action: () => Promise<void>) {
		setBusy(true);
		setError(null);
		try {
			await action();
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "That didn't work");
		}
		setBusy(false);
		onChanged();
	}

	if (editing) {
		return (
			<PartyForm
				members={members}
				party={party}
				onDone={(saved) => {
					setEditing(false);
					if (saved) {
						onChanged();
					}
				}}
			/>
		);
	}

	const groups = (planned ? CHOICES : (["attended"] as const)).map((status) => ({
		status,
		people: party.rsvps.filter((r) => r.status === status).flatMap((r) => byId.get(r.userId) ?? []),
	}));
	const replied = new Set(party.rsvps.map((r) => r.userId));
	const noReply = planned ? members.filter((m) => m.claimed && !replied.has(m.id)) : [];

	return (
		<Card className={`space-y-3 ${party.status === "cancelled" ? "opacity-60" : ""}`}>
			<div id={`party-${party.id}`} className="flex gap-3 scroll-mt-24">
				<Link to={`/t/${party.item.slug}`} className="w-16 shrink-0">
					<Poster path={party.item.posterPath} name={itemLabel(party.item)} size="w185" />
				</Link>
				<div className="min-w-0 flex-1 space-y-1">
					<div className="flex flex-wrap items-center gap-2">
						<Link
							to={`/t/${party.item.slug}`}
							className="text-lg leading-tight font-semibold hover:text-gold"
						>
							{itemLabel(party.item)}
						</Link>
						{party.status === "completed" && <Pill tone="green">watched</Pill>}
						{party.status === "cancelled" && <Pill>cancelled</Pill>}
						{planned && started && <Pill tone="hero">happening now?</Pill>}
						{!party.item.released && <Pill tone="gold">upcoming</Pill>}
					</div>
					<p className="text-sm">
						<span className="font-medium">{formatDateTime(party.scheduledAt)}</span>
						{planned && <span className="text-muted"> · {fromNow(party.scheduledAt)}</span>}
					</p>
					{party.location && <p className="text-sm text-zinc-300">📍 {party.location}</p>}
					{host && (
						<p className="text-xs text-muted">
							Hosted by <span aria-hidden>{host.emoji}</span> {host.displayName}
						</p>
					)}
				</div>
			</div>
			{party.notes && <p className="text-sm whitespace-pre-line text-zinc-300">{party.notes}</p>}

			{planned && me && (
				<div className="grid grid-cols-3 gap-1.5 sm:flex" role="radiogroup" aria-label="Your RSVP">
					{CHOICES.map((status) => (
						<button
							key={status}
							type="button"
							role="radio"
							aria-checked={party.myRsvp === status}
							disabled={busy}
							onClick={() => void run(() => send("POST", `/parties/${party.id}/rsvp`, { status }))}
							className={`min-h-10 rounded-lg border px-3 text-sm font-medium ${party.myRsvp === status ? "border-gold bg-gold/15 text-white" : "border-line text-muted hover:text-white"}`}
						>
							{RSVP_ICON[status]} {BUTTON_LABEL[status]}
						</button>
					))}
				</div>
			)}

			<dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
				{groups
					.filter((g) => g.people.length > 0)
					.map((g) => (
						<div key={g.status} className="flex items-center gap-1.5">
							<dt className="text-muted">
								{party.status === "completed" ? "Watched together" : RSVP_LABEL[g.status]}:
							</dt>
							<dd
								className="flex gap-0.5"
								aria-label={g.people.map((p) => p.displayName).join(", ")}
							>
								{g.people.map((p) => (
									<span key={p.id} title={p.displayName} aria-hidden>
										{p.emoji}
									</span>
								))}
							</dd>
						</div>
					))}
				{noReply.length > 0 && (
					<div className="flex items-center gap-1.5">
						<dt className="text-muted">No reply:</dt>
						<dd
							className="flex gap-0.5 opacity-50"
							aria-label={noReply.map((p) => p.displayName).join(", ")}
						>
							{noReply.map((p) => (
								<span key={p.id} title={p.displayName} aria-hidden>
									{p.emoji}
								</span>
							))}
						</dd>
					</div>
				)}
				{party.status === "completed" && groups[0]?.people.length === 0 && (
					<p className="text-muted">Nobody was marked as attending.</p>
				)}
			</dl>

			<ErrorNote error={error} />
			{planned && party.canManage && (
				<div className="flex flex-wrap gap-2 border-t border-line pt-3">
					{canWrap ? (
						<Button onClick={() => setCompleting(true)} disabled={busy}>
							✔ Wrap up & log watches
						</Button>
					) : (
						<p className="w-full text-xs text-muted">
							Once it starts, you can wrap up the party here and log it for everyone who came.
						</p>
					)}
					<Button variant="ghost" onClick={() => setEditing(true)} disabled={busy}>
						Edit
					</Button>
					<Button
						variant="danger"
						disabled={busy}
						onClick={() => {
							if (window.confirm("Cancel this party?")) {
								void run(() => send("POST", `/parties/${party.id}/cancel`));
							}
						}}
					>
						Cancel party
					</Button>
				</div>
			)}

			{completing && (
				<CompleteSheet
					party={party}
					members={members}
					onClose={() => setCompleting(false)}
					onDone={() => {
						setCompleting(false);
						onChanged();
					}}
				/>
			)}
		</Card>
	);
}

function CompleteSheet({
	party,
	members,
	onClose,
	onDone,
}: {
	party: Party;
	members: Array<Member>;
	onClose: () => void;
	onDone: () => void;
}) {
	const [attendees, setAttendees] = useState(
		() =>
			new Set(
				party.rsvps
					.filter((r) => r.status === "going" || r.status === "attended")
					.map((r) => r.userId),
			),
	);
	const [watchedOn, setWatchedOn] = useState(() => {
		const day = localDate(party.scheduledAt);
		const today = localToday();
		return day > today ? today : day;
	});
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const toggle = (id: number) =>
		setAttendees((current) => {
			const next = new Set(current);
			if (next.has(id)) {
				next.delete(id);
			} else {
				next.add(id);
			}
			return next;
		});

	async function submit() {
		setBusy(true);
		setError(null);
		try {
			await api("POST", `/parties/${party.id}/complete`, {
				attendees: [...attendees],
				watchedOn,
			});
			onDone();
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "Couldn't wrap up the party");
			setBusy(false);
		}
	}

	return (
		<Sheet title="Who came?" onClose={onClose}>
			<p className="text-sm text-muted">
				Everyone ticked gets a watch of{" "}
				<strong className="text-white">{itemLabel(party.item)}</strong> logged on the date below.
			</p>
			{!party.item.released && (
				<p className="rounded-lg border border-gold/40 bg-gold/10 px-3 py-2 text-sm text-gold">
					This isn't marked as released yet, so watches can't be logged for it.
				</p>
			)}
			<ul className="grid grid-cols-2 gap-2">
				{members.map((m) => (
					<li key={m.id}>
						<label
							className={`flex min-h-12 cursor-pointer items-center gap-2 rounded-lg border px-3 ${attendees.has(m.id) ? "border-gold bg-gold/10" : "border-line"}`}
						>
							<input type="checkbox" checked={attendees.has(m.id)} onChange={() => toggle(m.id)} />
							<span aria-hidden className="text-xl">
								{m.emoji}
							</span>
							<span className="truncate text-sm">{m.displayName}</span>
						</label>
					</li>
				))}
			</ul>
			<div className="space-y-1">
				<label htmlFor={`watched-on-${party.id}`} className="text-sm font-medium">
					Watched on
				</label>
				<input
					id={`watched-on-${party.id}`}
					type="date"
					value={watchedOn}
					max={localToday()}
					onChange={(e) => setWatchedOn(e.target.value)}
					className={inputClass}
				/>
				{watchedOn && <p className="text-xs text-muted">{formatDate(watchedOn)}</p>}
			</div>
			<ErrorNote error={error} />
			<Button
				className="w-full"
				onClick={submit}
				disabled={busy || !watchedOn || !party.item.released}
			>
				{attendees.size === 0
					? "Mark as done (log nothing)"
					: `Log it for ${attendees.size} ${attendees.size === 1 ? "person" : "people"}`}
			</Button>
		</Sheet>
	);
}
