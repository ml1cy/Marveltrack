import { useCallback, useEffect, useMemo, useState } from "react";
import type {
	AdminUser,
	BatchResult,
	ImportRow,
	ImportRowStatus,
	ImportSummary,
} from "../../../shared/api.ts";
import type { z } from "zod";
import type { importRowUpdateSchema } from "../../../shared/schemas.ts";
import { api, tmdbImage } from "../../api.ts";
import { Button, Card, ErrorNote, Pill, Spinner, fieldClass } from "../../components/ui.tsx";

const STATUS_LABEL: Record<ImportRowStatus, string> = {
	pending: "Not matched",
	matched: "Auto-matched",
	needs_review: "Needs review",
	confirmed: "Confirmed",
	no_match: "No TMDB entry",
	committed: "Imported",
};

const STATUS_ORDER: Array<ImportRowStatus> = [
	"pending",
	"matched",
	"needs_review",
	"confirmed",
	"no_match",
	"committed",
];

const STATUS_TONE: Record<ImportRowStatus, "default" | "gold" | "hero" | "green"> = {
	pending: "default",
	matched: "green",
	needs_review: "hero",
	confirmed: "green",
	no_match: "gold",
	committed: "default",
};

const KIND_LABEL = { movie: "Movie", show: "Show · S1", one_shot: "One-Shot", special: "Special" };

type Filter = "review" | "all";
type RowUpdate = z.input<typeof importRowUpdateSchema>;

export function ImportReview() {
	const [summary, setSummary] = useState<ImportSummary | null>(null);
	const [emojiByCode, setEmojiByCode] = useState<Record<string, string>>({});
	const [filter, setFilter] = useState<Filter>("review");
	const [progress, setProgress] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);

	const load = useCallback(async () => {
		const s = await api<ImportSummary>("GET", "/admin/import");
		setSummary(s);
	}, []);

	useEffect(() => {
		api<ImportSummary>("GET", "/admin/import")
			.then(setSummary)
			.catch((error_: unknown) =>
				setError(error_ instanceof Error ? error_.message : "Could not load"),
			);
		api<{ users: Array<AdminUser> }>("GET", "/admin/users")
			.then((r) => {
				const map: Record<string, string> = {};
				for (const u of r.users) {
					if (u.importCode) {
						map[u.importCode] = u.emoji;
					}
				}
				setEmojiByCode(map);
			})
			.catch((_error: unknown) => setEmojiByCode({}));
	}, []);

	/** Calls a batch endpoint until nothing remains, showing progress. */
	async function loop(path: string, verb: string) {
		setError(null);
		try {
			let done = 0;
			for (;;) {
				const r = await api<BatchResult>("POST", path);
				done += r.processed;
				setProgress(`${verb} ${done}… ${r.remaining} to go`);
				if (r.remaining === 0 || r.processed === 0) {
					break;
				}
			}
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "Something went wrong");
		} finally {
			setProgress(null);
			await load();
		}
	}

	async function simple(path: string) {
		setError(null);
		try {
			await api("POST", path);
			await load();
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "Something went wrong");
		}
	}

	async function updateRow(rowNo: number, body: RowUpdate) {
		setError(null);
		try {
			await api("PATCH", `/admin/import/rows/${rowNo}`, body);
			await load();
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "Something went wrong");
		}
	}

	const visible = useMemo(() => {
		if (!summary) {
			return [];
		}
		return filter === "all"
			? summary.rows
			: summary.rows.filter((r) => r.status === "needs_review" || r.status === "pending");
	}, [summary, filter]);

	if (!summary) {
		return error ? <ErrorNote error={error} /> : <Spinner />;
	}

	const { counts } = summary;
	const unresolved = counts.pending + counts.needs_review;
	const toCommit = counts.matched + counts.confirmed + counts.no_match;
	const busy = progress !== null;

	return (
		<div className="space-y-4">
			<Card className="space-y-3">
				<div className="flex flex-wrap gap-2">
					{STATUS_ORDER.map((s) => (
						<Pill key={s} tone={STATUS_TONE[s]}>
							{STATUS_LABEL[s]}: {counts[s]}
						</Pill>
					))}
				</div>

				{!summary.tmdbConfigured && counts.pending > 0 && (
					<p className="rounded-lg border border-gold/30 bg-gold/5 p-3 text-sm">
						<strong className="text-gold">TMDB_API_KEY isn't set.</strong> Set the secret to match
						posters, runtimes and episodes, or import from the list alone and match later in the
						catalog.
					</p>
				)}

				<div className="flex flex-wrap gap-2">
					{summary.tmdbConfigured && counts.pending > 0 && (
						<Button disabled={busy} onClick={() => loop("/admin/import/match", "Matched")}>
							Match {counts.pending} rows on TMDB
						</Button>
					)}
					{!summary.tmdbConfigured && counts.pending > 0 && (
						<Button disabled={busy} onClick={() => simple("/admin/import/skip-matching")}>
							Import without TMDB
						</Button>
					)}
					{toCommit > 0 && (
						<Button
							disabled={busy || unresolved > 0}
							onClick={() => loop("/admin/import/commit", "Imported")}
							title={unresolved > 0 ? "Resolve every row first" : undefined}
						>
							Import {toCommit} titles
						</Button>
					)}
					{counts.committed < summary.rows.length &&
						counts.pending < summary.rows.length - counts.committed && (
							<Button variant="ghost" disabled={busy} onClick={() => simple("/admin/import/reset")}>
								Start matching over
							</Button>
						)}
				</div>
				{counts.committed === summary.rows.length && (
					<p className="text-sm text-emerald-300">All {counts.committed} titles imported. 🎉</p>
				)}
				{progress && (
					<p className="text-sm text-muted" role="status">
						{progress}
					</p>
				)}
				{unresolved > 0 && counts.pending === 0 && (
					<p className="text-sm text-muted">
						Review the {unresolved} flagged rows below, then import.
					</p>
				)}
				<ErrorNote error={error} />
			</Card>

			<div className="flex gap-2" role="tablist">
				<FilterTab active={filter === "review"} onClick={() => setFilter("review")}>
					To review ({unresolved})
				</FilterTab>
				<FilterTab active={filter === "all"} onClick={() => setFilter("all")}>
					All {summary.rows.length}
				</FilterTab>
			</div>

			{visible.length === 0 ? (
				<Card className="text-center text-sm text-muted">Nothing to review here. 🎉</Card>
			) : (
				<ul className="space-y-3">
					{visible.map((row) => (
						<RowCard
							key={row.rowNo}
							row={row}
							emojiByCode={emojiByCode}
							onUpdate={updateRow}
							disabled={busy}
						/>
					))}
				</ul>
			)}
		</div>
	);
}

function FilterTab({
	active,
	onClick,
	children,
}: {
	active: boolean;
	onClick: () => void;
	children: React.ReactNode;
}) {
	return (
		<button
			type="button"
			role="tab"
			aria-selected={active}
			onClick={onClick}
			className={`rounded-full px-4 py-1.5 text-sm font-medium ${active ? "bg-zinc-100 text-ink" : "bg-panel-2 text-muted"}`}
		>
			{children}
		</button>
	);
}

function RowCard({
	row,
	emojiByCode,
	onUpdate,
	disabled,
}: {
	row: ImportRow;
	emojiByCode: Record<string, string>;
	onUpdate: (rowNo: number, body: RowUpdate) => Promise<void>;
	disabled: boolean;
}) {
	const [manualId, setManualId] = useState("");
	const [chrono, setChrono] = useState(String(row.chronoOrder ?? row.rowNo));
	const locked = row.status === "committed" || disabled;
	const seen = row.seenBy.split("").map((c) => emojiByCode[c] ?? c);

	return (
		<li>
			<Card className="space-y-3">
				<div className="flex flex-wrap items-start gap-3">
					<span className="w-8 shrink-0 pt-0.5 font-mono text-sm text-muted">#{row.rowNo}</span>
					<div className="min-w-0 flex-1">
						<p className="font-semibold">{row.name}</p>
						<p className="text-xs text-muted">
							{KIND_LABEL[row.kind]} · {row.year ?? "?"} · {row.franchise}
							{row.upcoming && " · upcoming"}
						</p>
						<p
							className="mt-1 text-lg tracking-widest"
							aria-label={`Seen by ${row.seenBy || "nobody"}`}
						>
							{seen.length ? (
								seen.join(" ")
							) : (
								<span className="text-xs tracking-normal text-muted">nobody yet</span>
							)}
						</p>
					</div>
					<div className="flex flex-col items-end gap-1">
						<Pill tone={STATUS_TONE[row.status]}>{STATUS_LABEL[row.status]}</Pill>
						{row.note && <span className="max-w-48 text-right text-xs text-muted">{row.note}</span>}
					</div>
				</div>

				{row.candidates && row.candidates.length > 0 && (
					<ul className="flex gap-2 overflow-x-auto pb-1">
						{row.candidates.map((c) => {
							const selected = c.id === row.tmdbId && row.status !== "no_match";
							const img = tmdbImage(c.posterPath);
							return (
								<li key={c.id} className="w-28 shrink-0">
									<button
										type="button"
										disabled={locked}
										onClick={() => onUpdate(row.rowNo, { action: "confirm", tmdbId: c.id })}
										className={`flex w-full flex-col gap-1 rounded-xl border p-1.5 text-left text-xs transition-colors ${selected ? "border-gold bg-gold/10" : "border-line hover:border-zinc-500"} disabled:cursor-default`}
										title={c.overview}
									>
										{img ? (
											<img
												src={img}
												alt=""
												loading="lazy"
												className="aspect-[2/3] w-full rounded-lg bg-panel-2 object-cover"
											/>
										) : (
											<div className="flex aspect-[2/3] w-full items-center justify-center rounded-lg bg-panel-2 text-2xl">
												🎬
											</div>
										)}
										<span className="line-clamp-2 font-medium">{c.name}</span>
										<span className="text-muted">
											{c.date?.slice(0, 4) ?? "—"} · {c.score}%
										</span>
									</button>
								</li>
							);
						})}
					</ul>
				)}

				{row.status !== "committed" && (
					<div className="flex flex-wrap items-center gap-2">
						{row.status === "needs_review" && row.tmdbId && (
							<Button disabled={locked} onClick={() => onUpdate(row.rowNo, { action: "confirm" })}>
								Confirm highlighted
							</Button>
						)}
						<form
							className="flex gap-2"
							onSubmit={(e) => {
								e.preventDefault();
								const id = Number(manualId);
								if (Number.isInteger(id) && id > 0) {
									void onUpdate(row.rowNo, { action: "confirm", tmdbId: id });
								}
							}}
						>
							<input
								inputMode="numeric"
								pattern="[0-9]*"
								value={manualId}
								onChange={(e) => setManualId(e.target.value)}
								placeholder="TMDB id"
								aria-label={`TMDB id for ${row.name}`}
								className={`${fieldClass} w-28`}
								disabled={locked}
							/>
							<Button type="submit" variant="ghost" disabled={locked || !manualId}>
								Use id
							</Button>
						</form>
						{row.status !== "no_match" ? (
							<Button
								variant="ghost"
								disabled={locked}
								onClick={() => onUpdate(row.rowNo, { action: "no_match" })}
							>
								No TMDB entry
							</Button>
						) : (
							<Button
								variant="ghost"
								disabled={locked}
								onClick={() => onUpdate(row.rowNo, { action: "reopen" })}
							>
								Reopen
							</Button>
						)}
						<label className="ml-auto flex items-center gap-2 text-xs text-muted">
							Chrono #
							<input
								inputMode="numeric"
								value={chrono}
								onChange={(e) => setChrono(e.target.value)}
								onBlur={() => {
									const n = Number(chrono);
									if (Number.isInteger(n) && n > 0 && n !== (row.chronoOrder ?? row.rowNo)) {
										void onUpdate(row.rowNo, { chronoOrder: n });
									}
								}}
								className={`${fieldClass} w-16 text-center`}
								disabled={locked}
							/>
						</label>
					</div>
				)}
			</Card>
		</li>
	);
}
