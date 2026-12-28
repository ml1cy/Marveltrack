// Shared pieces for lists, polls and parties: item rows, who's-seen-it emojis, a bottom sheet
// and a searchable picker over everything that can be listed.
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import type { CatalogItem, Member, TierItem } from "../../shared/api.ts";
import { useAuth } from "../auth.tsx";
import { useApi } from "../useApi.ts";
import { Pill, Spinner, inputClass } from "./ui.tsx";
import { KIND_LABEL, Poster } from "./watch.tsx";

export const itemKey = (i: Pick<TierItem, "targetType" | "targetId">) =>
	`${i.targetType}:${i.targetId}`;

export const itemLabel = (i: Pick<TierItem, "name" | "seasonNumber">) =>
	i.seasonNumber === null ? i.name : `${i.name} S${i.seasonNumber}`;

/** "title:12" → a target, for links like /parties?new=title:12. */
export function parseItemKey(key: string | null) {
	const m = key ? /^(title|season):(\d+)$/.exec(key) : null;
	return m ? { targetType: m[1] === "title" ? "title" : "season", targetId: Number(m[2]) } : null;
}

const FOCUSABLE =
	'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// The element that most recently lost focus: when a sheet opens with an autoFocus field,
// focus has already left the opener by the time the sheet's effect runs.
let lastFocus: EventTarget | null = null;
export const isFocusable = (t: unknown): t is HTMLElement =>
	typeof t === "object" && t !== null && "focus" in t && "isConnected" in t;
if (typeof document !== "undefined") {
	document.addEventListener("focusout", (e) => {
		lastFocus = e.target;
	});
}

/** Keep Tab inside the dialog: wrap from the last focusable element to the first and back. */
export function trapTab(e: globalThis.KeyboardEvent, box: HTMLElement) {
	const items = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent);
	const first = items[0];
	const last = items.at(-1);
	if (!first || !last) {
		e.preventDefault();
		return;
	}
	const active = document.activeElement;
	if (e.shiftKey && (active === first || active === box)) {
		e.preventDefault();
		last.focus();
	} else if (!e.shiftKey && active === last) {
		e.preventDefault();
		first.focus();
	}
}

/**
 * A modal bottom sheet (centered dialog on wider screens). Focus moves into it on open,
 * stays inside while it's open, and goes back to whatever opened it on close.
 */
export function Sheet({
	title,
	onClose,
	children,
}: {
	title: string;
	onClose: () => void;
	children: ReactNode;
}) {
	const boxRef = useRef<HTMLDivElement>(null);
	const closeRef = useRef(onClose);
	useEffect(() => {
		closeRef.current = onClose;
	}, [onClose]);
	useEffect(() => {
		const box = boxRef.current;
		// Children mount first, so an autoFocus field inside already has focus; the opener
		// is whatever was focused just before the sheet appeared.
		const opener = box?.contains(document.activeElement) ? lastFocus : document.activeElement;
		if (box && !box.contains(document.activeElement)) {
			box.focus();
		}
		const onKey = (e: globalThis.KeyboardEvent) => {
			if (e.key === "Escape") {
				closeRef.current();
			} else if (e.key === "Tab" && box) {
				trapTab(e, box);
			}
		};
		window.addEventListener("keydown", onKey);
		const overflow = document.body.style.overflow;
		document.body.style.overflow = "hidden";
		return () => {
			window.removeEventListener("keydown", onKey);
			document.body.style.overflow = overflow;
			if (isFocusable(opener) && opener.isConnected) {
				opener.focus({ preventScroll: true });
			}
		};
	}, []);
	return (
		<div
			className="fixed inset-0 z-30 flex items-end justify-center bg-black/60 sm:items-center"
			onClick={onClose}
		>
			<div
				ref={boxRef}
				role="dialog"
				aria-modal="true"
				aria-label={title}
				tabIndex={-1}
				onClick={(e) => e.stopPropagation()}
				className="relative flex max-h-[88dvh] w-full max-w-md flex-col gap-3 rounded-t-[20px] border border-b-0 border-line bg-panel p-4 pt-5 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl shadow-black/60 focus:outline-none sm:rounded-2xl sm:border-b android:rounded-t-[28px] sm:android:rounded-[28px]"
			>
				{/* The grab handle phones show on sheets that come up from the bottom. */}
				<span
					aria-hidden
					className="absolute top-1.5 left-1/2 hidden h-1.5 w-10 -translate-x-1/2 rounded-full bg-zinc-600 touch:block sm:touch:hidden android:h-1 android:w-8"
				/>
				<div className="flex items-center gap-2">
					<h2 className="mr-auto text-lg font-semibold">{title}</h2>
					<button
						type="button"
						onClick={onClose}
						aria-label="Close"
						className="grid size-9 place-items-center rounded-full bg-panel-2 text-sm text-zinc-300 hover:text-white"
					>
						✕
					</button>
				</div>
				<div className="-mx-1 space-y-3 overflow-y-auto px-1">{children}</div>
			</div>
		</div>
	);
}

/** Every member's emoji: bright if they've seen it, faded if not. */
export function SeenBy({ members, ids }: { members: Array<Member>; ids: Array<number> }) {
	const seen = new Set(ids);
	const names = members.filter((m) => seen.has(m.id)).map((m) => m.displayName);
	return (
		<span
			className="inline-flex gap-0.5 text-sm"
			aria-label={names.length ? `Seen by ${names.join(", ")}` : "Nobody has seen it"}
			title={names.length ? `Seen by ${names.join(", ")}` : "Nobody has seen it"}
		>
			{members.map((m) => (
				<span key={m.id} aria-hidden className={seen.has(m.id) ? "" : "opacity-20 grayscale"}>
					{m.emoji}
				</span>
			))}
		</span>
	);
}

/** Poster, name, kind and who's seen it; `children` go on the right (actions). */
export function ItemRow({
	item,
	members,
	children,
	extra,
	link = true,
}: {
	item: CatalogItem;
	members: Array<Member>;
	children?: ReactNode;
	extra?: ReactNode;
	link?: boolean;
}) {
	const name = (
		<span className="line-clamp-2 font-semibold">
			{item.name}
			{item.seasonNumber !== null && (
				<span className="text-muted"> · Season {item.seasonNumber}</span>
			)}
		</span>
	);
	return (
		<div className="flex items-center gap-3">
			<Poster
				path={item.posterPath}
				name={itemLabel(item)}
				size="w92"
				className="w-10 shrink-0 rounded-md text-[8px] [&>span]:text-[9px]"
			/>
			<div className="min-w-0 flex-1 space-y-0.5">
				{link ? (
					<Link to={`/t/${item.slug}`} className="hover:text-gold">
						{name}
					</Link>
				) : (
					name
				)}
				<div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
					<span>{item.seasonNumber === null ? KIND_LABEL[item.kind] : "Season"}</span>
					{!item.released && <Pill tone="gold">upcoming</Pill>}
					<SeenBy members={members} ids={item.seenBy} />
				</div>
				{extra}
			</div>
			{children}
		</div>
	);
}

/**
 * A searchable list of everything that can be listed, polled or partied.
 * With `selected`, items toggle and the sheet stays open until Done.
 */
export function ItemPicker({
	title,
	members,
	onPick,
	onClose,
	exclude,
	selected,
	suggestions,
}: {
	title: string;
	members: Array<Member>;
	onPick: (item: CatalogItem) => void;
	onClose: () => void;
	exclude?: Set<string>;
	selected?: Set<string>;
	// Shown first when there's no search (e.g. the group queue).
	suggestions?: { label: string; items: Array<CatalogItem> };
}) {
	const { me } = useAuth();
	const { data, error } = useApi<{ items: Array<CatalogItem> }>("/items");
	const [q, setQ] = useState("");
	const [unseen, setUnseen] = useState(false);

	const results = useMemo(() => {
		const words = q.toLowerCase().split(/\s+/).filter(Boolean);
		return (data?.items ?? []).filter((i) => {
			if (exclude?.has(itemKey(i))) {
				return false;
			}
			if (unseen && me && i.seenBy.includes(me.id)) {
				return false;
			}
			const label = itemLabel(i).toLowerCase();
			return words.every((w) => label.includes(w));
		});
	}, [data, q, unseen, exclude, me]);

	const shownSuggestions =
		!q && suggestions ? suggestions.items.filter((i) => !exclude?.has(itemKey(i))) : [];

	const option = (item: CatalogItem) => {
		const on = selected?.has(itemKey(item)) ?? false;
		return (
			<li key={itemKey(item)}>
				<button
					type="button"
					onClick={() => onPick(item)}
					aria-pressed={selected ? on : undefined}
					className={`w-full rounded-lg p-1.5 text-left hover:bg-panel-2 ${on ? "bg-panel-2 ring-2 ring-gold" : ""}`}
				>
					<ItemRow item={item} members={members} link={false}>
						{selected && (
							<span aria-hidden className={`text-lg ${on ? "text-gold" : "text-zinc-600"}`}>
								{on ? "✓" : "＋"}
							</span>
						)}
					</ItemRow>
				</button>
			</li>
		);
	};

	return (
		<Sheet title={title} onClose={onClose}>
			<div className="sticky top-0 z-10 space-y-2 bg-panel pb-1">
				<input
					type="search"
					value={q}
					onChange={(e) => setQ(e.target.value)}
					placeholder="Search movies, shows, specials…"
					aria-label="Search"
					className={inputClass}
					autoFocus
				/>
				<label className="flex items-center gap-2 text-sm text-muted">
					<input type="checkbox" checked={unseen} onChange={(e) => setUnseen(e.target.checked)} />
					Only ones I haven't seen
				</label>
			</div>
			{error && <p className="text-sm text-red-300">{error}</p>}
			{!data && !error && <Spinner />}
			{shownSuggestions.length > 0 && (
				<section>
					<h3 className="mb-1 text-sm font-medium text-muted">{suggestions?.label}</h3>
					<ul className="space-y-1">{shownSuggestions.map(option)}</ul>
				</section>
			)}
			{data && (
				<section>
					{shownSuggestions.length > 0 && (
						<h3 className="mb-1 text-sm font-medium text-muted">Everything</h3>
					)}
					{results.length === 0 ? (
						<p className="p-3 text-sm text-muted">Nothing matches.</p>
					) : (
						<ul className="space-y-1">{results.map(option)}</ul>
					)}
				</section>
			)}
		</Sheet>
	);
}

// ---------- Dates & times ----------

const pad = (n: number) => String(n).padStart(2, "0");

/** A timestamp as the viewer's local calendar date (YYYY-MM-DD). */
export function localDate(ms: number): string {
	const d = new Date(ms);
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** For <input type="datetime-local">. */
export function toLocalInput(ms: number): string {
	const d = new Date(ms);
	return `${localDate(ms)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromLocalInput(value: string): number | null {
	const ms = new Date(value).getTime();
	return Number.isNaN(ms) ? null : ms;
}

export function formatDateTime(ms: number): string {
	return new Date(ms).toLocaleString(undefined, {
		weekday: "short",
		month: "short",
		day: "numeric",
		hour: "numeric",
		minute: "2-digit",
	});
}

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

/** "in 3 days", "tomorrow", "2 hours ago". */
export function fromNow(ms: number, now = Date.now()): string {
	const diff = ms - now;
	const abs = Math.abs(diff);
	if (abs < 60 * 60_000) {
		return relative.format(Math.round(diff / 60_000), "minute");
	}
	if (abs < 24 * 3_600_000) {
		return relative.format(Math.round(diff / 3_600_000), "hour");
	}
	return relative.format(Math.round(diff / 86_400_000), "day");
}
