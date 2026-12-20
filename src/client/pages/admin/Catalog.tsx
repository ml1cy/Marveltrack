import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router";
import type {
	AdminCatalog,
	AdminCatalogTitle,
	Franchise,
	ImportCandidate,
	Kind,
	SyncBatchResult,
	TmdbType,
} from "../../../shared/api.ts";
import { FRANCHISES, KINDS } from "../../../shared/api.ts";
import { api, send } from "../../api.ts";
import { Sheet } from "../../components/items.tsx";
import {
	Button,
	Card,
	ErrorNote,
	Pill,
	Spinner,
	fieldClass,
	inputClass,
} from "../../components/ui.tsx";
import { KIND_LABEL, Poster, Segmented, year } from "../../components/watch.tsx";

type Filter = "all" | "unlinked" | "problems";
const FILTERS: Array<{ value: Filter; label: string }> = [
	{ value: "all", label: "All" },
	{ value: "unlinked", label: "Not linked" },
	{ value: "problems", label: "Sync errors" },
];

const tmdbUrl = (type: TmdbType, id: number) => `https://www.themoviedb.org/${type}/${id}`;
const typeFor = (kind: Kind): TmdbType => (kind === "show" ? "tv" : "movie");
const syncStep = (body: { force?: boolean }) =>
	api<SyncBatchResult>("POST", "/admin/catalog/sync", body);
const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

function syncedLabel(ms: number | null) {
	if (ms === null) {
		return "not synced yet";
	}
	return `synced ${new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`;
}

function StatusPill({ t }: { t: AdminCatalogTitle }) {
	if (t.tmdbId === null) {
		return (
			<Pill tone={t.match ? "hero" : "default"}>{t.match ? "needs a match" : "not linked"}</Pill>
		);
	}
	if (t.syncError) {
		return <Pill tone="hero">sync error</Pill>;
	}
	return (
		<Pill tone={t.syncedAt ? "green" : "gold"}>{t.syncedAt ? "linked" : "linked · sync due"}</Pill>
	);
}

/** A list of TMDB search results to pick from. */
function Candidates({
	candidates,
	type,
	onPick,
	busy,
}: {
	candidates: Array<ImportCandidate>;
	type: TmdbType;
	onPick: (c: ImportCandidate) => void;
	busy: boolean;
}) {
	if (candidates.length === 0) {
		return <p className="text-sm text-muted">No results.</p>;
	}
	return (
		<ul className="space-y-2">
			{candidates.map((c) => (
				<li key={c.id} className="flex items-start gap-3 rounded-xl bg-panel-2 p-2">
					<Poster
						path={c.posterPath}
						name={c.name}
						size="w92"
						className="w-10 shrink-0 rounded text-[6px]"
					/>
					<div className="min-w-0 flex-1 text-sm">
						<p className="font-semibold">
							{c.name} <span className="font-normal text-muted">{year(c.date) ?? "no date"}</span>
						</p>
						<p className="line-clamp-2 text-xs text-muted">{c.overview || "No overview."}</p>
						<p className="text-xs text-muted">
							Match {c.score}% ·{" "}
							<a
								href={tmdbUrl(type, c.id)}
								target="_blank"
								rel="noreferrer"
								className="text-gold underline"
							>
								TMDB #{c.id}
							</a>
						</p>
					</div>
					<Button variant="ghost" className="shrink-0" disabled={busy} onClick={() => onPick(c)}>
						Use
					</Button>
				</li>
			))}
		</ul>
	);
}

/** Search TMDB by name and year. */
function TmdbSearch({
	type,
	initialQuery,
	initialYear,
	onPick,
	busy,
}: {
	type: TmdbType;
	initialQuery: string;
	initialYear: string;
	onPick: (c: ImportCandidate) => void;
	busy: boolean;
}) {
	const [q, setQ] = useState(initialQuery);
	const [y, setY] = useState(initialYear);
	const [results, setResults] = useState<Array<ImportCandidate> | null>(null);
	const [searching, setSearching] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function search(e: FormEvent) {
		e.preventDefault();
		setSearching(true);
		setError(null);
		try {
			const params = new URLSearchParams({ type, q });
			if (y.trim()) {
				params.set("year", y.trim());
			}
			const res = await api<{ candidates: Array<ImportCandidate> }>(
				"GET",
				`/admin/catalog/search?${params.toString()}`,
			);
			setResults(res.candidates);
		} catch (error_) {
			setError(errorText(error_, "Search failed"));
		} finally {
			setSearching(false);
		}
	}

	return (
		<div className="space-y-2">
			<form onSubmit={search} className="flex gap-2">
				<label className="min-w-0 flex-1">
					<span className="sr-only">Search TMDB {type === "tv" ? "shows" : "movies"}</span>
					<input
						className={inputClass}
						value={q}
						onChange={(e) => setQ(e.target.value)}
						placeholder="Title"
					/>
				</label>
				<label className="w-20">
					<span className="sr-only">Year</span>
					<input
						className={inputClass}
						inputMode="numeric"
						value={y}
						onChange={(e) => setY(e.target.value)}
						placeholder="Year"
					/>
				</label>
				<Button type="submit" variant="ghost" disabled={searching || q.trim().length < 2}>
					{searching ? "…" : "Search"}
				</Button>
			</form>
			<ErrorNote error={error} />
			{results && <Candidates candidates={results} type={type} onPick={onPick} busy={busy} />}
		</div>
	);
}

function TitleEditor({
	title,
	tmdbConfigured,
	onClose,
	onChanged,
}: {
	title: AdminCatalogTitle;
	tmdbConfigured: boolean;
	onClose: () => void;
	onChanged: () => void;
}) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [form, setForm] = useState({
		name: title.name,
		franchise: title.franchise,
		releaseOrder: String(title.releaseOrder),
		chronoOrder: title.chronoOrder === null ? "" : String(title.chronoOrder),
		releaseDate: title.releaseDate ?? "",
		status: title.status,
	});
	const type = title.tmdbType ?? typeFor(title.kind);

	async function run(action: () => Promise<string | null>) {
		setBusy(true);
		setError(null);
		setNotice(null);
		try {
			setNotice(await action());
			onChanged();
		} catch (error_) {
			setError(errorText(error_, "Something went wrong"));
		} finally {
			setBusy(false);
		}
	}

	const linkTo = (c: ImportCandidate) =>
		run(async () => {
			const res = await api<{ syncError: string | null }>(
				"PUT",
				`/admin/catalog/${title.id}/tmdb`,
				{
					tmdb: { type, id: c.id },
				},
			);
			return res.syncError
				? `Linked, but the sync failed: ${res.syncError}`
				: `Linked to ${c.name} and synced.`;
		});

	function save(e: FormEvent) {
		e.preventDefault();
		void run(async () => {
			await send("PATCH", `/admin/catalog/${title.id}`, {
				name: form.name,
				franchise: form.franchise,
				releaseOrder: Number(form.releaseOrder),
				chronoOrder: form.chronoOrder.trim() ? Number(form.chronoOrder) : null,
				releaseDate: form.releaseDate || null,
				status: form.status,
			});
			return "Saved.";
		});
	}

	return (
		<Sheet title={title.name} onClose={onClose}>
			<p className="text-sm text-muted">
				{KIND_LABEL[title.kind]} · {title.franchise}
				{title.kind === "show" && ` · ${title.seasons} seasons, ${title.episodes} episodes`} ·{" "}
				<Link to={`/t/${title.slug}`} className="text-gold underline">
					Title page
				</Link>
			</p>

			<section className="space-y-2" aria-label="TMDB">
				<h3 className="text-sm font-semibold tracking-wide text-muted uppercase">TMDB</h3>
				{title.tmdbId !== null ? (
					<>
						<p className="text-sm">
							Linked to{" "}
							<a
								href={tmdbUrl(type, title.tmdbId)}
								target="_blank"
								rel="noreferrer"
								className="text-gold underline"
							>
								{type === "tv" ? "TV" : "movie"} #{title.tmdbId}
							</a>{" "}
							· <span className="text-muted">{syncedLabel(title.syncedAt)}</span>
						</p>
						{title.syncError && <ErrorNote error={`Last sync: ${title.syncError}`} />}
						<div className="flex flex-wrap gap-2">
							<Button
								variant="ghost"
								disabled={busy || !tmdbConfigured}
								onClick={() =>
									run(async () => {
										const res = await api<{ syncError: string | null }>(
											"POST",
											`/admin/catalog/${title.id}/sync`,
										);
										return res.syncError ? `Sync failed: ${res.syncError}` : "Synced.";
									})
								}
							>
								Sync now
							</Button>
							<Button
								variant="danger"
								disabled={busy}
								onClick={() => {
									if (
										window.confirm(
											"Unlink from TMDB? Its seasons and dates stay; streaming info goes.",
										)
									) {
										void run(async () => {
											await send("PUT", `/admin/catalog/${title.id}/tmdb`, { tmdb: null });
											return "Unlinked.";
										});
									}
								}}
							>
								Unlink
							</Button>
						</div>
					</>
				) : tmdbConfigured ? (
					<>
						{title.match && (
							<>
								<p className="text-sm text-muted">
									The matcher wasn't sure{title.match.note ? ` (${title.match.note})` : ""}. Pick
									one, or search below.
								</p>
								<Candidates
									candidates={title.match.candidates.slice(0, 4)}
									type={type}
									onPick={linkTo}
									busy={busy}
								/>
							</>
						)}
						<TmdbSearch
							type={type}
							initialQuery={title.name}
							initialYear={year(title.releaseDate) ?? ""}
							onPick={linkTo}
							busy={busy}
						/>
					</>
				) : (
					<p className="text-sm text-muted">Set the TMDB_API_KEY secret to link titles.</p>
				)}
			</section>

			<form className="space-y-3" onSubmit={save} aria-label="Edit title">
				<h3 className="text-sm font-semibold tracking-wide text-muted uppercase">Details</h3>
				<label className="block space-y-1 text-sm">
					<span>Name</span>
					<input
						className={inputClass}
						value={form.name}
						maxLength={120}
						onChange={(e) => setForm({ ...form, name: e.target.value })}
					/>
				</label>
				<div className="grid grid-cols-2 gap-2">
					<label className="block space-y-1 text-sm">
						<span>Franchise</span>
						<select
							className={inputClass}
							value={form.franchise}
							onChange={(e) => {
								const f = FRANCHISES.find((x) => x === e.target.value);
								if (f) {
									setForm({ ...form, franchise: f });
								}
							}}
						>
							{FRANCHISES.map((f) => (
								<option key={f}>{f}</option>
							))}
						</select>
					</label>
					<label className="block space-y-1 text-sm">
						<span>Status</span>
						<select
							className={inputClass}
							value={form.status}
							onChange={(e) =>
								setForm({
									...form,
									status: e.target.value === "upcoming" ? "upcoming" : "released",
								})
							}
						>
							<option value="released">Released</option>
							<option value="upcoming">Upcoming</option>
						</select>
					</label>
					<label className="block space-y-1 text-sm">
						<span>Release order</span>
						<input
							className={inputClass}
							type="number"
							min={1}
							value={form.releaseOrder}
							onChange={(e) => setForm({ ...form, releaseOrder: e.target.value })}
						/>
					</label>
					<label className="block space-y-1 text-sm">
						<span>Timeline order</span>
						<input
							className={inputClass}
							type="number"
							min={1}
							placeholder="Same as release"
							value={form.chronoOrder}
							onChange={(e) => setForm({ ...form, chronoOrder: e.target.value })}
						/>
					</label>
				</div>
				<label className="block space-y-1 text-sm">
					<span>Release date</span>
					<input
						className={inputClass}
						type="date"
						value={form.releaseDate}
						onChange={(e) => setForm({ ...form, releaseDate: e.target.value })}
					/>
				</label>
				{title.tmdbId !== null && (
					<p className="text-xs text-muted">
						The release date and status follow TMDB on the next sync.
					</p>
				)}
				<Button type="submit" disabled={busy} className="w-full">
					Save details
				</Button>
			</form>

			<ErrorNote error={error} />
			{notice && (
				<p role="status" className="text-sm text-emerald-300">
					{notice}
				</p>
			)}
		</Sheet>
	);
}

function AddTitle({ onClose, onAdded }: { onClose: () => void; onAdded: (slug: string) => void }) {
	const [type, setType] = useState<TmdbType>("movie");
	const [picked, setPicked] = useState<ImportCandidate | null>(null);
	const [kind, setKind] = useState<Kind>("movie");
	const [franchise, setFranchise] = useState<Franchise>("MCU");
	const [name, setName] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	function pick(c: ImportCandidate) {
		setPicked(c);
		setName(c.name);
	}

	async function add() {
		if (!picked) {
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const res = await api<{ slug: string; syncError: string | null }>("POST", "/admin/catalog", {
				tmdbType: type,
				tmdbId: picked.id,
				kind,
				franchise,
				name: name.trim(),
				releaseDate: picked.date,
			});
			onAdded(res.slug);
		} catch (error_) {
			setError(errorText(error_, "Couldn't add it"));
			setBusy(false);
		}
	}

	return (
		<Sheet title="Add a title" onClose={onClose}>
			<Segmented<TmdbType>
				label="Movie or show"
				value={type}
				options={[
					{ value: "movie", label: "Movie, One-Shot, special" },
					{ value: "tv", label: "Show" },
				]}
				onChange={(t) => {
					setType(t);
					setPicked(null);
					setKind(t === "tv" ? "show" : "movie");
				}}
			/>
			{picked ? (
				<div className="space-y-3">
					<p className="text-sm">
						<span className="font-semibold">{picked.name}</span>{" "}
						<span className="text-muted">
							{year(picked.date) ?? "no date"} · TMDB #{picked.id}
						</span>{" "}
						<button type="button" className="text-gold underline" onClick={() => setPicked(null)}>
							change
						</button>
					</p>
					<label className="block space-y-1 text-sm">
						<span>Name in the catalog</span>
						<input
							className={inputClass}
							value={name}
							maxLength={120}
							onChange={(e) => setName(e.target.value)}
						/>
					</label>
					<div className="grid grid-cols-2 gap-2">
						<label className="block space-y-1 text-sm">
							<span>Kind</span>
							<select
								className={inputClass}
								value={kind}
								disabled={type === "tv"}
								onChange={(e) => {
									const k = KINDS.find((x) => x === e.target.value);
									if (k) {
										setKind(k);
									}
								}}
							>
								{KINDS.filter((k) => (type === "tv" ? k === "show" : k !== "show")).map((k) => (
									<option key={k} value={k}>
										{KIND_LABEL[k]}
									</option>
								))}
							</select>
						</label>
						<label className="block space-y-1 text-sm">
							<span>Franchise</span>
							<select
								className={inputClass}
								value={franchise}
								onChange={(e) => {
									const f = FRANCHISES.find((x) => x === e.target.value);
									if (f) {
										setFranchise(f);
									}
								}}
							>
								{FRANCHISES.map((f) => (
									<option key={f}>{f}</option>
								))}
							</select>
						</label>
					</div>
					<p className="text-xs text-muted">
						It goes at the end of the release order; shows get their seasons and episodes from TMDB.
					</p>
					<Button className="w-full" disabled={busy || !name.trim()} onClick={add}>
						{busy ? "Adding…" : "Add to the catalog"}
					</Button>
				</div>
			) : (
				<TmdbSearch
					key={type}
					type={type}
					initialQuery=""
					initialYear=""
					onPick={pick}
					busy={busy}
				/>
			)}
			<ErrorNote error={error} />
		</Sheet>
	);
}

export function CatalogAdmin() {
	const [data, setData] = useState<AdminCatalog | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [progress, setProgress] = useState<string | null>(null);
	const [running, setRunning] = useState(false);
	const [filter, setFilter] = useState<Filter>("all");
	const [query, setQuery] = useState("");
	const [editing, setEditing] = useState<number | null>(null);
	const [adding, setAdding] = useState(false);

	const load = useCallback(() => {
		api<AdminCatalog>("GET", "/admin/catalog")
			.then((d) => {
				setData(d);
				setError(null);
			})
			.catch((error_: unknown) => setError(errorText(error_, "Couldn't load the catalog")));
	}, []);
	useEffect(load, [load]);

	/** Runs batch requests until nothing is left, showing progress. */
	async function loop(
		label: string,
		first: () => Promise<{ remaining: number }>,
		next: () => Promise<{ remaining: number }>,
	) {
		setRunning(true);
		setError(null);
		try {
			let res = await first();
			for (let i = 0; res.remaining > 0 && i < 200; i++) {
				setProgress(`${label}… ${res.remaining} to go`);
				res = await next();
			}
			setProgress(`${label}: done.`);
		} catch (error_) {
			setError(errorText(error_, `${label} stopped`));
			setProgress(null);
		} finally {
			setRunning(false);
			load();
		}
	}

	const autoMatch = () =>
		loop(
			"Matching",
			() => api<{ remaining: number }>("POST", "/admin/catalog/auto-match"),
			() => api<{ remaining: number }>("POST", "/admin/catalog/auto-match"),
		);
	const syncAll = (force: boolean) => {
		return loop(
			"Syncing",
			() => syncStep({ force }),
			() => syncStep({}),
		);
	};

	if (!data) {
		return error ? <ErrorNote error={error} /> : <Spinner />;
	}

	const titles = data.titles;
	const linked = titles.filter((t) => t.tmdbId !== null);
	const unlinked = titles.length - linked.length;
	const unchecked = titles.filter((t) => t.tmdbId === null && !t.match).length;
	const due = linked.filter((t) => t.syncedAt === null).length;
	const problems = linked.filter((t) => t.syncError).length;
	const needle = query.trim().toLowerCase();
	const shown = titles.filter(
		(t) =>
			(filter === "all" ||
				(filter === "unlinked" && t.tmdbId === null) ||
				(filter === "problems" && t.syncError !== null)) &&
			(!needle || t.name.toLowerCase().includes(needle)),
	);
	const editingTitle = titles.find((t) => t.id === editing) ?? null;

	return (
		<div className="space-y-4">
			<Card className="space-y-3">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<h2 className="font-semibold">TMDB data</h2>
					<Pill tone={data.tmdbConfigured ? "green" : "hero"}>
						{data.tmdbConfigured ? "API key set" : "no API key"}
					</Pill>
				</div>
				<p className="text-sm text-muted">
					{linked.length} of {titles.length} titles linked
					{unlinked > 0 && ` · ${unlinked} not linked`}
					{due > 0 && ` · ${due} waiting for a sync`}
					{problems > 0 && ` · ${problems} sync errors`}. Linked titles refresh about once a day:
					posters, dates, runtimes, new seasons and episodes, and where to stream.
				</p>
				{!data.tmdbConfigured && (
					<p className="text-sm">
						Set the <code className="text-gold">TMDB_API_KEY</code> secret on the Worker, then come
						back here to match the catalog.
					</p>
				)}
				{data.tmdbConfigured && (
					<div className="flex flex-wrap gap-2">
						<Button disabled={running || unchecked === 0} onClick={autoMatch}>
							{unchecked > 0 ? `Auto-match ${unchecked} titles` : "Auto-match done"}
						</Button>
						<Button variant="ghost" disabled={running || due === 0} onClick={() => syncAll(false)}>
							Sync {due || ""} now
						</Button>
						<Button
							variant="ghost"
							disabled={running || linked.length === 0}
							onClick={() => syncAll(true)}
						>
							Refresh everything
						</Button>
						<Button variant="ghost" disabled={running} onClick={() => setAdding(true)}>
							＋ Add a title
						</Button>
					</div>
				)}
				{progress && (
					<p role="status" className="text-sm text-gold">
						{progress}
					</p>
				)}
				<ErrorNote error={error} />
			</Card>

			<div className="flex flex-wrap items-center gap-2">
				<Segmented<Filter> label="Show" value={filter} options={FILTERS} onChange={setFilter} />
				<label className="min-w-40 flex-1">
					<span className="sr-only">Filter by name</span>
					<input
						className={`${fieldClass} w-full`}
						placeholder="Filter by name"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
					/>
				</label>
			</div>

			{shown.length === 0 ? (
				<p className="py-6 text-center text-sm text-muted">
					{titles.length === 0 ? (
						<>
							No titles yet.{" "}
							<Link to="/admin/import" className="text-gold underline">
								Import the original list
							</Link>{" "}
							first.
						</>
					) : (
						"Nothing matches."
					)}
				</p>
			) : (
				<ul className="space-y-1">
					{shown.map((t) => (
						<li key={t.id}>
							<button
								type="button"
								onClick={() => setEditing(t.id)}
								className="flex w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-panel-2"
							>
								<span className="w-8 shrink-0 text-right text-xs text-zinc-400 tabular-nums">
									{t.releaseOrder}
								</span>
								<Poster
									path={t.posterPath}
									name={t.name}
									size="w92"
									className="w-9 shrink-0 rounded text-[6px]"
								/>
								<span className="min-w-0 flex-1">
									<span className="block truncate text-sm font-medium">{t.name}</span>
									<span className="block text-xs text-muted">
										{KIND_LABEL[t.kind]} · {t.franchise} · {year(t.releaseDate) ?? "no date"}
										{t.status === "upcoming" && " · upcoming"}
									</span>
								</span>
								<StatusPill t={t} />
							</button>
						</li>
					))}
				</ul>
			)}

			{editingTitle && (
				<TitleEditor
					key={editingTitle.id}
					title={editingTitle}
					tmdbConfigured={data.tmdbConfigured}
					onClose={() => setEditing(null)}
					onChanged={load}
				/>
			)}
			{adding && (
				<AddTitle
					onClose={() => setAdding(false)}
					onAdded={(slug) => {
						setAdding(false);
						setProgress(`Added. It's at /t/${slug}.`);
						load();
					}}
				/>
			)}
		</div>
	);
}
