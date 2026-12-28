import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { CatalogItem, Lists, Member, Poll, Polls } from "../../shared/api.ts";
import { POLL_OPTIONS_MAX } from "../../shared/api.ts";
import { api, send } from "../api.ts";
import { ItemPicker, ItemRow, fromNow, itemKey, itemLabel } from "../components/items.tsx";
import {
	Button,
	Card,
	ErrorNote,
	Heading,
	Pill,
	Spinner,
	fieldClass,
	inputClass,
} from "../components/ui.tsx";
import { Poster } from "../components/watch.tsx";
import { useApi } from "../useApi.ts";
import { ListTabs } from "../components/ListTabs.tsx";

const HOUR = 3_600_000;
const DEADLINES = [
	{ value: "", label: "No deadline (close it by hand)" },
	{ value: String(3 * HOUR), label: "In 3 hours" },
	{ value: String(24 * HOUR), label: "In 1 day" },
	{ value: String(3 * 24 * HOUR), label: "In 3 days" },
	{ value: String(7 * 24 * HOUR), label: "In 1 week" },
];

export function PollsPage() {
	const { data, error, reload } = useApi<Polls>("/polls");
	const [params, setParams] = useSearchParams();
	const creating = params.get("new") === "1";
	const setCreating = (on: boolean) => setParams(on ? { new: "1" } : {}, { replace: true });

	return (
		<div>
			<Heading sub="Can't agree? Vote on it. One vote each; change it any time until it closes.">
				Polls
			</Heading>
			<ListTabs />
			<ErrorNote error={error} />
			{!data && !error && <Spinner />}
			{data && (
				<div className="space-y-4">
					{creating ? (
						<NewPoll
							members={data.members}
							onDone={(created) => {
								setCreating(false);
								if (created) {
									reload();
								}
							}}
						/>
					) : (
						<Button onClick={() => setCreating(true)}>🗳️ New poll</Button>
					)}

					{data.open.length === 0 && !creating && (
						<Card className="text-center text-sm text-muted">No open polls right now.</Card>
					)}
					{data.open.length > 0 && (
						<section className="space-y-3">
							<h2 className="text-base font-semibold">Open</h2>
							{data.open.map((p) => (
								<PollCard key={p.id} poll={p} members={data.members} onChanged={reload} />
							))}
						</section>
					)}

					{data.closed.length > 0 && (
						<section className="space-y-3">
							<h2 className="pt-2 text-base font-semibold">Closed</h2>
							{data.closed.map((p) => (
								<PollCard key={p.id} poll={p} members={data.members} onChanged={reload} />
							))}
						</section>
					)}
				</div>
			)}
		</div>
	);
}

function NewPoll({
	members,
	onDone,
}: {
	members: Array<Member>;
	onDone: (created: boolean) => void;
}) {
	const { data: lists } = useApi<Lists>("/lists");
	const [question, setQuestion] = useState("What should we watch next?");
	const [options, setOptions] = useState<Array<CatalogItem>>([]);
	const [deadline, setDeadline] = useState(String(24 * HOUR));
	const [picking, setPicking] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const queue = lists?.group?.items.map((i) => i.item) ?? [];
	const chosen = new Set(options.map(itemKey));
	const full = options.length >= POLL_OPTIONS_MAX;

	const toggle = (item: CatalogItem) =>
		setOptions((current) =>
			current.some((o) => itemKey(o) === itemKey(item))
				? current.filter((o) => itemKey(o) !== itemKey(item))
				: current.length >= POLL_OPTIONS_MAX
					? current
					: [...current, item],
		);

	async function submit() {
		setBusy(true);
		setError(null);
		try {
			await api("POST", "/polls", {
				question,
				options: options.map(({ targetType, targetId }) => ({ targetType, targetId })),
				closesAt: deadline ? Date.now() + Number(deadline) : null,
			});
			onDone(true);
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "Couldn't start the poll");
			setBusy(false);
		}
	}

	return (
		<Card className="space-y-4">
			<h2 className="text-lg font-semibold">New poll</h2>
			<div className="space-y-1">
				<label htmlFor="poll-question" className="text-sm font-medium">
					Question
				</label>
				<input
					id="poll-question"
					value={question}
					maxLength={140}
					onChange={(e) => setQuestion(e.target.value)}
					className={inputClass}
				/>
			</div>

			<div className="space-y-2">
				<p className="text-sm font-medium">
					Options{" "}
					<span className="text-muted">
						({options.length}/{POLL_OPTIONS_MAX}, at least 2)
					</span>
				</p>
				{options.length > 0 && (
					<ul className="space-y-2">
						{options.map((o) => (
							<li key={itemKey(o)} className="rounded-lg bg-panel-2 p-1.5">
								<ItemRow item={o} members={members} link={false}>
									<button
										type="button"
										onClick={() => toggle(o)}
										aria-label={`Remove ${itemLabel(o)}`}
										className="min-h-10 rounded-lg px-3 text-muted hover:text-white"
									>
										✕
									</button>
								</ItemRow>
							</li>
						))}
					</ul>
				)}
				{queue.some((i) => !chosen.has(itemKey(i))) && !full && (
					<div className="space-y-1">
						<p className="text-xs text-muted">From the group queue:</p>
						<div className="flex flex-wrap gap-1.5">
							{queue
								.filter((i) => !chosen.has(itemKey(i)))
								.map((i) => (
									<button
										key={itemKey(i)}
										type="button"
										onClick={() => toggle(i)}
										className="rounded-full border border-line bg-ink px-3 py-1.5 text-sm hover:border-gold"
									>
										＋ {itemLabel(i)}
									</button>
								))}
						</div>
					</div>
				)}
				<Button variant="ghost" onClick={() => setPicking(true)} disabled={full}>
					＋ Pick from everything
				</Button>
			</div>

			<div className="space-y-1">
				<label htmlFor="poll-deadline" className="text-sm font-medium">
					Voting closes
				</label>
				<select
					id="poll-deadline"
					value={deadline}
					onChange={(e) => setDeadline(e.target.value)}
					className={`${fieldClass} w-full sm:w-auto`}
				>
					{DEADLINES.map((d) => (
						<option key={d.value} value={d.value}>
							{d.label}
						</option>
					))}
				</select>
			</div>

			<ErrorNote error={error} />
			<div className="flex gap-2">
				<Button onClick={submit} disabled={busy || options.length < 2 || !question.trim()}>
					Start poll
				</Button>
				<Button variant="ghost" onClick={() => onDone(false)}>
					Cancel
				</Button>
			</div>

			{picking && (
				<ItemPicker
					title={`Options (${options.length}/${POLL_OPTIONS_MAX})`}
					members={members}
					selected={chosen}
					suggestions={{ label: "Group queue", items: queue }}
					onPick={toggle}
					onClose={() => setPicking(false)}
				/>
			)}
		</Card>
	);
}

function PollCard({
	poll,
	members,
	onChanged,
}: {
	poll: Poll;
	members: Array<Member>;
	onChanged: () => void;
}) {
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const open = poll.status === "open";
	const total = poll.options.reduce((n, o) => n + o.votes.length, 0);
	const creator = members.find((m) => m.id === poll.createdBy);
	const winner = poll.options.find((o) => o.id === poll.winnerOptionId);
	const leading = Math.max(0, ...poll.options.map((o) => o.votes.length));
	const byId = new Map(members.map((m) => [m.id, m]));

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

	return (
		<Card className="space-y-3">
			<div className="flex flex-wrap items-start gap-2">
				<div className="mr-auto">
					<h3 className="text-lg font-semibold">{poll.question}</h3>
					<p className="text-xs text-muted">
						{creator && (
							<>
								<span aria-hidden>{creator.emoji}</span> {creator.displayName} ·{" "}
							</>
						)}
						{total} {total === 1 ? "vote" : "votes"}
						{open && poll.closesAt && <> · closes {fromNow(poll.closesAt)}</>}
						{!open && poll.closesAt && <> · closed {fromNow(poll.closesAt)}</>}
					</p>
				</div>
				{open ? <Pill tone="green">open</Pill> : <Pill>closed</Pill>}
			</div>

			<div role={open ? "radiogroup" : undefined} aria-label={open ? poll.question : undefined}>
				<ul className="space-y-2" aria-label={open ? undefined : poll.question}>
					{poll.options.map((o) => {
						const pct = total ? Math.round((o.votes.length / total) * 100) : 0;
						const mine = poll.myVote === o.id;
						const won = winner?.id === o.id;
						const ahead = open && o.votes.length > 0 && o.votes.length === leading;
						const body = (
							<>
								<span
									aria-hidden
									className={`absolute inset-y-0 left-0 rounded-lg ${won ? "bg-gold/25" : mine ? "bg-hero/30" : "bg-panel-2"}`}
									style={{ width: `${pct}%` }}
								/>
								<span className="relative flex items-center gap-3">
									<Poster
										path={o.item.posterPath}
										name={itemLabel(o.item)}
										size="w92"
										className="w-8 shrink-0 rounded text-[7px] [&>span]:text-[8px]"
									/>
									<span className="min-w-0 flex-1">
										<span className="block truncate font-medium">
											{won && "🏆 "}
											{itemLabel(o.item)}
											{ahead && <span className="sr-only"> (leading)</span>}
										</span>
										<span className="flex gap-0.5 text-sm" aria-label={`${o.votes.length} votes`}>
											{o.votes.map((id) => (
												<span key={id} title={byId.get(id)?.displayName} aria-hidden>
													{byId.get(id)?.emoji}
												</span>
											))}
										</span>
									</span>
									<span className="text-sm font-semibold tabular-nums">{pct}%</span>
									{mine && <span className="sr-only">(your vote)</span>}
								</span>
							</>
						);
						return (
							<li key={o.id}>
								{open ? (
									<button
										type="button"
										role="radio"
										aria-checked={mine}
										disabled={busy}
										onClick={() =>
											void run(() => send("POST", `/polls/${poll.id}/vote`, { optionId: o.id }))
										}
										className={`relative w-full overflow-hidden rounded-lg border p-2 text-left ${mine ? "border-hero" : "border-line hover:border-zinc-500"}`}
									>
										{body}
									</button>
								) : (
									<div
										className={`relative overflow-hidden rounded-lg border p-2 ${won ? "border-gold" : "border-line"}`}
									>
										{body}
									</div>
								)}
							</li>
						);
					})}
				</ul>
			</div>

			{!open && winner && poll.tied && (
				<p className="text-xs text-muted">It was a tie; the option listed first wins.</p>
			)}
			{!open && !winner && <p className="text-sm text-muted">Nobody voted.</p>}
			<ErrorNote error={error} />

			<div className="flex flex-wrap gap-2">
				{open && poll.myVote !== null && (
					<Button
						variant="ghost"
						disabled={busy}
						onClick={() => void run(() => send("DELETE", `/polls/${poll.id}/vote`))}
					>
						Take back my vote
					</Button>
				)}
				{!open &&
					winner &&
					(poll.partyId ? (
						<Link
							to={`/parties#party-${poll.partyId}`}
							className="inline-flex min-h-10 items-center rounded-lg border border-line bg-panel-2 px-4 text-sm font-semibold hover:border-zinc-500"
						>
							🍿 Party planned →
						</Link>
					) : (
						<Link
							to={`/parties?new=${itemKey(winner.item)}&poll=${poll.id}`}
							className="inline-flex min-h-10 items-center rounded-lg bg-hero px-4 text-sm font-semibold hover:bg-hero-dark"
						>
							🍿 Plan a watch party for it
						</Link>
					))}
				{poll.canManage && open && (
					<Button
						variant="ghost"
						disabled={busy}
						onClick={() => void run(() => send("POST", `/polls/${poll.id}/close`))}
					>
						Close voting now
					</Button>
				)}
				{poll.canManage && (
					<Button
						variant="danger"
						disabled={busy}
						onClick={() => {
							if (window.confirm("Delete this poll and its votes?")) {
								void run(() => send("DELETE", `/polls/${poll.id}`));
							}
						}}
					>
						Delete
					</Button>
				)}
			</div>
		</Card>
	);
}
