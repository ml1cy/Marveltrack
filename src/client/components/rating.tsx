import { useState } from "react";
import type { KeyboardEvent } from "react";
import type { Member, OpinionTarget, RatingSummary, Review } from "../../shared/api.ts";
import { REVIEW_MAX } from "../../shared/api.ts";
import { api } from "../api.ts";
import { Button, ErrorNote, inputClass } from "./ui.tsx";
import { MemberEmoji } from "./watch.tsx";
import { haptic } from "../platform.ts";

const starsLabel = (stars: number) => `${stars} out of 5 stars`;

/** Read-only stars with half-star (or finer) fill. `value` is in stars, 0–5. */
export function Stars({ value, className = "" }: { value: number; className?: string }) {
	return (
		<span
			role="img"
			aria-label={starsLabel(value)}
			className={`relative inline-block leading-none whitespace-nowrap ${className}`}
		>
			<span className="text-zinc-700" aria-hidden>
				★★★★★
			</span>
			<span
				className="absolute inset-y-0 left-0 overflow-hidden text-gold"
				style={{ width: `${(value / 5) * 100}%` }}
				aria-hidden
			>
				★★★★★
			</span>
		</span>
	);
}

/** Half-star picker. `value` is in steps: 1 = ½ star … 10 = 5 stars. */
export function StarInput({
	value,
	onChange,
	disabled,
}: {
	value: number | null;
	onChange: (steps: number) => void;
	disabled?: boolean;
}) {
	const [hover, setHover] = useState<number | null>(null);
	const shown = hover ?? value ?? 0;

	function onKeyDown(e: KeyboardEvent) {
		const delta =
			e.key === "ArrowRight" || e.key === "ArrowUp"
				? 1
				: e.key === "ArrowLeft" || e.key === "ArrowDown"
					? -1
					: 0;
		if (delta) {
			e.preventDefault();
			onChange(Math.min(10, Math.max(1, (value ?? 0) + delta)));
		}
	}

	return (
		<div
			role="radiogroup"
			aria-label="Your rating"
			onKeyDown={onKeyDown}
			onMouseLeave={() => setHover(null)}
			className="inline-flex text-4xl leading-none"
		>
			{[1, 2, 3, 4, 5].map((star) => (
				<span key={star} className="relative inline-block">
					<span className="text-zinc-700" aria-hidden>
						★
					</span>
					<span
						className="absolute inset-y-0 left-0 overflow-hidden text-gold"
						style={{ width: shown >= star * 2 ? "100%" : shown === star * 2 - 1 ? "50%" : "0%" }}
						aria-hidden
					>
						★
					</span>
					{[star * 2 - 1, star * 2].map((step, half) => (
						<button
							key={step}
							type="button"
							role="radio"
							aria-checked={value === step}
							aria-label={starsLabel(step / 2)}
							tabIndex={value === step || (value === null && step === 1) ? 0 : -1}
							disabled={disabled}
							onMouseEnter={() => setHover(step)}
							onFocus={() => setHover(step)}
							onBlur={() => setHover(null)}
							onClick={() => onChange(step)}
							className={`absolute inset-y-0 w-1/2 ${half === 0 ? "left-0" : "right-0"} disabled:cursor-not-allowed`}
						/>
					))}
				</span>
			))}
		</div>
	);
}

/** Review text, blurred when it could spoil something until the reader taps through. */
export function ReviewText({ review, viewerWatched }: { review: Review; viewerWatched: boolean }) {
	const [revealed, setRevealed] = useState(false);
	if (!review.review) {
		return null;
	}
	const reason = !viewerWatched
		? "You haven't watched this yet."
		: review.hasSpoilers
			? "Marked as containing spoilers."
			: null;
	if (!reason || revealed) {
		return <p className="text-sm whitespace-pre-line text-zinc-200">{review.review}</p>;
	}
	return (
		<div className="relative min-h-16">
			<p
				aria-hidden
				className="line-clamp-4 text-sm whitespace-pre-line text-zinc-200 blur-sm select-none"
			>
				{review.review}
			</p>
			<button
				type="button"
				onClick={() => setRevealed(true)}
				className="absolute inset-0 flex flex-col items-center justify-center gap-0.5 rounded-lg bg-ink/60 px-3 text-center text-xs"
			>
				<span className="font-semibold text-gold">⚠️ Possible spoilers</span>
				<span className="text-muted">{reason} Tap to read anyway.</span>
			</button>
		</div>
	);
}

export function RatingPanel({
	target,
	summary,
	members,
	meId,
	onChanged,
	showSummary = true,
}: {
	target: OpinionTarget;
	summary: RatingSummary;
	members: Array<Member>;
	meId: number;
	onChanged: () => void;
	// Off where the average is already shown (season cards).
	showSummary?: boolean;
}) {
	const mine = summary.mine;
	const [editing, setEditing] = useState(false);
	const [text, setText] = useState(mine?.review ?? "");
	const [spoilers, setSpoilers] = useState(mine?.hasSpoilers ?? false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const byId = new Map(members.map((m) => [m.id, m]));
	const others = summary.reviews.filter((r) => r.userId !== meId);

	async function save(stars: number, review: string | null, hasSpoilers: boolean) {
		setBusy(true);
		setError(null);
		try {
			await api("PUT", "/ratings", { ...target, stars, review, hasSpoilers });
			haptic();
			setEditing(false);
			onChanged();
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "Couldn't save that");
		} finally {
			setBusy(false);
		}
	}

	async function remove() {
		if (!confirm(mine?.review ? "Delete your rating and review?" : "Delete your rating?")) {
			return;
		}
		setBusy(true);
		try {
			await api("POST", "/ratings/remove", target);
			setText("");
			setSpoilers(false);
			onChanged();
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "Couldn't delete that");
		} finally {
			setBusy(false);
		}
	}

	return (
		<div className="space-y-3">
			{showSummary && (
				<div className="flex flex-wrap items-center gap-x-3 gap-y-1">
					{summary.average === null ? (
						<span className="text-sm text-muted">No ratings yet</span>
					) : (
						<>
							<Stars value={summary.average} className="text-xl" />
							<span className="text-sm text-muted">
								{summary.average.toFixed(1)} · {summary.count} rating
								{summary.count === 1 ? "" : "s"}
							</span>
						</>
					)}
				</div>
			)}

			{summary.viewerWatched ? (
				<div className="space-y-2 rounded-xl bg-panel-2 p-3">
					<div className="flex flex-wrap items-center gap-3">
						<StarInput
							value={mine?.stars ?? null}
							disabled={busy}
							onChange={(stars) =>
								void save(stars, mine?.review ?? null, mine?.hasSpoilers ?? false)
							}
						/>
						<span className="text-sm text-muted">
							{mine ? `${mine.stars / 2} ★` : "Tap to rate"}
						</span>
					</div>
					{mine && !editing && (
						<div className="space-y-2">
							{mine.review && (
								<p className="text-sm whitespace-pre-line text-zinc-200">{mine.review}</p>
							)}
							<div className="flex gap-3 text-sm">
								<button
									type="button"
									onClick={() => {
										setText(mine.review ?? "");
										setSpoilers(mine.hasSpoilers);
										setEditing(true);
									}}
									className="text-gold underline"
								>
									{mine.review ? "Edit review" : "Write a review"}
								</button>
								<button
									type="button"
									disabled={busy}
									onClick={() => void remove()}
									className="text-muted underline"
								>
									Delete rating
								</button>
							</div>
						</div>
					)}
					{mine && editing && (
						<form
							className="space-y-2"
							onSubmit={(e) => {
								e.preventDefault();
								void save(mine.stars, text.trim() || null, spoilers);
							}}
						>
							<label className="block text-sm">
								<span className="sr-only">Your review</span>
								<textarea
									value={text}
									maxLength={REVIEW_MAX}
									rows={4}
									onChange={(e) => setText(e.target.value)}
									placeholder="What did you think?"
									className={`${inputClass} py-2`}
								/>
							</label>
							<label className="flex items-center gap-2 text-sm text-muted">
								<input
									type="checkbox"
									checked={spoilers}
									onChange={(e) => setSpoilers(e.target.checked)}
									className="size-4 accent-hero"
								/>
								Contains spoilers (keeps it blurred for everyone)
							</label>
							<div className="flex gap-2">
								<Button type="submit" disabled={busy}>
									Save review
								</Button>
								<Button variant="ghost" onClick={() => setEditing(false)}>
									Cancel
								</Button>
							</div>
						</form>
					)}
					<ErrorNote error={error} />
				</div>
			) : (
				<p className="text-sm text-muted">Log a watch to rate it.</p>
			)}

			{others.length > 0 && (
				<ul className="space-y-3">
					{others.map((r) => {
						const m = byId.get(r.userId);
						return (
							<li key={r.userId} className="flex gap-3">
								{m && <MemberEmoji member={m} className="text-2xl" />}
								<div className="min-w-0 flex-1 space-y-1">
									<p className="flex flex-wrap items-center gap-2 text-sm">
										<span className="font-semibold">{m?.displayName ?? "Someone"}</span>
										<Stars value={r.stars / 2} />
										<span className="text-xs text-muted">
											{new Date(r.updatedAt).toLocaleDateString()}
										</span>
									</p>
									<ReviewText review={r} viewerWatched={summary.viewerWatched} />
								</div>
							</li>
						);
					})}
				</ul>
			)}
		</div>
	);
}
