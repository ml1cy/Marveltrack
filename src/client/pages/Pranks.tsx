// The site owner's prank screen: pick people who have the app open, then send them fake ads,
// pop-ups in your own words, a Thanos snap, an upside-down app or a fake paywall. Only the owner
// sees it (the server answers 404 to anyone else).

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Navigate } from "react-router";
import type { Prank, PrankResult, PrankTarget } from "../../shared/pranks.ts";
import { AD_DURATIONS, AD_PRESETS, AD_REPEATS, FLIP_SECONDS } from "../../shared/pranks.ts";
import { api } from "../api.ts";
import { useAuth } from "../auth.tsx";
import {
	Button,
	Card,
	ErrorNote,
	Heading,
	SectionTitle,
	Spinner,
	inputClass,
} from "../components/ui.tsx";
import { useApi } from "../useApi.ts";

type Person = PrankTarget;
type Result = PrankResult;

const names = (people: Array<Person>, ids: Array<number>) => {
	const list = ids.map((id) => {
		const p = people.find((q) => q.id === id);
		return p?.you ? "you" : (p?.displayName ?? "someone");
	});
	return list.length <= 1 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
};

/** "Lucas has" but "you have" and "Lucas and Evan have". */
const one = (people: Array<Person>, ids: Array<number>) =>
	ids.length === 1 && !people.find((p) => p.id === ids[0])?.you;

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function describe(result: Result, people: Array<Person>): string {
	const parts: Array<string> = [];
	if (result.delivered.length > 0) {
		parts.push(`Sent to ${names(people, result.delivered)}.`);
	}
	if (result.waiting.length > 0) {
		parts.push(
			`${capital(names(people, result.waiting))} ${one(people, result.waiting) ? "has" : "have"} the app in the background, so it's waiting there.`,
		);
	}
	if (result.offline.length > 0) {
		parts.push(
			`${capital(names(people, result.offline))} ${one(people, result.offline) ? "isn't" : "aren't"} in the app right now.`,
		);
	}
	if (result.unknown.length > 0) {
		parts.push(
			`Sent to ${names(people, result.unknown)}, who ${result.unknown.length === 1 ? "hides their" : "hide their"} status, so it only lands if they're in.`,
		);
	}
	return parts.join(" ");
}

/** A page in the app from what was typed: "/catalog", "catalog" or a full link to this site. */
function appPath(typed: string): string | null {
	const text = typed.trim();
	if (text === "") {
		return null;
	}
	try {
		const url = new URL(
			text.startsWith("/") || text.includes("://") ? text : `/${text}`,
			location.origin,
		);
		return url.origin === location.origin ? `${url.pathname}${url.search}${url.hash}` : text;
	} catch {
		return text;
	}
}

const chip = (on: boolean) =>
	`min-h-10 rounded-full border px-3 text-sm font-medium ${on ? "border-gold bg-gold/15 text-gold" : "border-line bg-panel-2 hover:border-zinc-500"}`;

function Choice<T extends string | number>({
	label,
	options,
	value,
	onChange,
	format,
}: {
	label: string;
	options: ReadonlyArray<T>;
	value: T;
	onChange: (v: T) => void;
	format: (v: T) => string;
}) {
	return (
		<fieldset className="mt-3">
			<legend className="mb-1.5 text-sm text-muted">{label}</legend>
			<div className="flex flex-wrap gap-2">
				{options.map((o) => (
					<button
						key={o}
						type="button"
						aria-pressed={o === value}
						className={chip(o === value)}
						onClick={() => onChange(o)}
					>
						{format(o)}
					</button>
				))}
			</div>
		</fieldset>
	);
}

function Field({ label, children }: { label: string; children: ReactNode }) {
	return (
		<label className="block text-sm">
			<span className="mb-1 block text-muted">{label}</span>
			{children}
		</label>
	);
}

export function PranksPage() {
	const { me } = useAuth();
	const { data, error, reload } = useApi<{ people: Array<Person> }>(me?.owner ? "/pranks" : null);
	const [picked, setPicked] = useState<Set<number>>(new Set());
	const [status, setStatus] = useState("");
	const [sendError, setSendError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	// Ad
	const [preset, setPreset] = useState<string>("random");
	const [custom, setCustom] = useState({ emoji: "🦎", title: "", body: "", cta: "" });
	const [every, setEvery] = useState<number>(30);
	const [minutes, setMinutes] = useState<number>(5);
	// Pop-up
	const [toast, setToast] = useState({ emoji: "📣", title: "", body: "", url: "" });
	// Flip
	const [seconds, setSeconds] = useState<number>(30);

	// Who's in changes all the time: look again every 15 seconds.
	useEffect(() => {
		const timer = setInterval(reload, 15_000);
		return () => clearInterval(timer);
	}, [reload]);

	if (!me) {
		return <Spinner />;
	}
	if (!me.owner) {
		return <Navigate to="/me" replace />;
	}

	const people = data?.people ?? [];
	// You first, then on screen, in the background, unknown and offline.
	const rank = (p: Person) => (p.you ? -1 : p.online ? 0 : p.background ? 1 : p.hidden ? 2 : 3);
	const sorted = [...people].sort(
		(a, b) => rank(a) - rank(b) || a.displayName.localeCompare(b.displayName),
	);
	const online = people.filter((p) => p.online && !p.you);
	const self = people.find((p) => p.you);
	const targets = [...picked].filter((id) => people.some((p) => p.id === id));

	const toggle = (id: number) =>
		setPicked((current) => {
			const next = new Set(current);
			if (next.has(id)) {
				next.delete(id);
			} else {
				next.add(id);
			}
			return next;
		});

	const send = async (prank: Prank) => {
		if (targets.length === 0) {
			setSendError("Pick someone first.");
			return;
		}
		setBusy(true);
		setSendError(null);
		setStatus("");
		try {
			const result = await api<Result>("POST", "/pranks", { to: targets, prank });
			setStatus(describe(result, people));
		} catch (error_) {
			setSendError(error_ instanceof Error ? error_.message : "Couldn't send that");
		} finally {
			setBusy(false);
		}
	};

	const writingAd = preset === "custom";
	const adReady =
		!writingAd ||
		(custom.emoji.trim() && custom.title.trim() && custom.body.trim() && custom.cta.trim());

	return (
		<div className="space-y-5 pb-24 lg:pb-6">
			<Heading sub="Only you can see this page. Pranks go to people who have the app open, and leave nothing behind.">
				Pranks
			</Heading>

			<section aria-labelledby="prank-who">
				<SectionTitle
					id="prank-who"
					action={
						<button type="button" className="text-sm text-gold underline" onClick={reload}>
							Refresh
						</button>
					}
				>
					Who
				</SectionTitle>
				<Card>
					<ErrorNote error={error} />
					{!data ? (
						!error && <Spinner />
					) : people.length === 0 ? (
						<p className="text-sm text-muted">Nobody else has joined yet.</p>
					) : (
						<>
							<div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
								<span className="text-muted">
									{online.length} {online.length === 1 ? "other" : "others"} online
								</span>
								<button
									type="button"
									className={chip(false)}
									disabled={online.length === 0}
									onClick={() => setPicked(new Set(online.map((p) => p.id)))}
								>
									Everyone online
								</button>
								{self && (
									<button
										type="button"
										className={chip(false)}
										onClick={() => setPicked(new Set([self.id]))}
									>
										Just me
									</button>
								)}
								<button type="button" className={chip(false)} onClick={() => setPicked(new Set())}>
									Clear
								</button>
							</div>
							<ul className="grid gap-1 sm:grid-cols-2">
								{sorted.map((p) => (
									<li key={p.id}>
										<label
											className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-panel-2 ${p.online || p.background || p.hidden ? "" : "text-muted"}`}
										>
											<input
												type="checkbox"
												className="size-5 accent-gold"
												checked={picked.has(p.id)}
												onChange={() => toggle(p.id)}
											/>
											<span
												aria-hidden
												className={`text-xl ${p.online || p.background || p.hidden ? "" : "opacity-50"}`}
											>
												{p.emoji}
											</span>
											<span className="min-w-0 flex-1 truncate">
												{p.you ? (
													<>
														You <span className="text-muted">(all your devices)</span>
													</>
												) : (
													<>
														{p.displayName} <span className="text-muted">@{p.username}</span>
													</>
												)}
											</span>
											<span className="shrink-0 text-xs">
												{p.online ? (
													<span className="text-emerald-400">● Online</span>
												) : p.background ? (
													<span className="text-gold">In the background</span>
												) : p.hidden ? (
													<span className="text-muted">Status hidden</span>
												) : (
													<span className="text-muted">Offline</span>
												)}
											</span>
										</label>
									</li>
								))}
							</ul>
						</>
					)}
				</Card>
			</section>

			<div
				role="status"
				className={`sticky top-[calc(var(--bar-top)+0.5rem)] z-10 rounded-xl border border-line bg-panel-2 px-4 py-3 text-sm shadow-lg shadow-black/40 lg:top-4 ${status || sendError ? "" : "sr-only"}`}
			>
				{sendError ? <span className="text-hero-light">{sendError}</span> : status}
			</div>

			<section aria-labelledby="prank-ad">
				<SectionTitle id="prank-ad">Fake ad</SectionTitle>
				<Card>
					<p className="text-sm text-muted">
						A full-screen ad. The ✕ jumps away the first time they go for it.
					</p>
					<fieldset className="mt-3">
						<legend className="mb-1.5 text-sm text-muted">Which ad</legend>
						<div className="flex flex-wrap gap-2">
							<button
								type="button"
								aria-pressed={preset === "random"}
								className={chip(preset === "random")}
								onClick={() => setPreset("random")}
							>
								🎲 A random one each time
							</button>
							{AD_PRESETS.map((a) => (
								<button
									key={a.id}
									type="button"
									aria-pressed={preset === a.id}
									className={chip(preset === a.id)}
									onClick={() => setPreset(a.id)}
									title={a.body}
								>
									{a.emoji} {a.title}
								</button>
							))}
							<button
								type="button"
								aria-pressed={writingAd}
								className={chip(writingAd)}
								onClick={() => setPreset("custom")}
							>
								✏️ Write my own
							</button>
						</div>
					</fieldset>
					{writingAd && (
						<div className="mt-3 grid gap-3 sm:grid-cols-[6rem_1fr]">
							<Field label="Emoji">
								<input
									className={inputClass}
									value={custom.emoji}
									maxLength={16}
									onChange={(e) => setCustom({ ...custom, emoji: e.target.value })}
								/>
							</Field>
							<Field label="Headline">
								<input
									className={inputClass}
									value={custom.title}
									maxLength={80}
									placeholder="Hot single Skrulls in your area"
									onChange={(e) => setCustom({ ...custom, title: e.target.value })}
								/>
							</Field>
							<div className="sm:col-span-2">
								<Field label="Text">
									<input
										className={inputClass}
										value={custom.body}
										maxLength={160}
										placeholder="They could be anyone."
										onChange={(e) => setCustom({ ...custom, body: e.target.value })}
									/>
								</Field>
							</div>
							<div className="sm:col-span-2">
								<Field label="Button">
									<input
										className={inputClass}
										value={custom.cta}
										maxLength={24}
										placeholder="Meet them"
										onChange={(e) => setCustom({ ...custom, cta: e.target.value })}
									/>
								</Field>
							</div>
						</div>
					)}
					<Choice
						label="How often"
						options={AD_REPEATS}
						value={every}
						onChange={setEvery}
						format={(v) => (v === 0 ? "Once" : v === 60 ? "Every minute" : `Every ${v} seconds`)}
					/>
					{every > 0 && (
						<Choice
							label="For"
							options={AD_DURATIONS}
							value={minutes}
							onChange={setMinutes}
							format={(v) => `${v} minutes`}
						/>
					)}
					<Button
						className="mt-4"
						disabled={busy || !adReady}
						onClick={() =>
							void send({
								kind: "ad",
								preset: writingAd
									? null
									: (AD_PRESETS.find((a) => a.id === preset)?.id ?? "random"),
								custom: writingAd ? custom : null,
								every,
								minutes,
							})
						}
					>
						Send ad
					</Button>
				</Card>
			</section>

			<section aria-labelledby="prank-toast">
				<SectionTitle id="prank-toast">Pop-up</SectionTitle>
				<Card>
					<p className="text-sm text-muted">
						A banner like the app's own, in your words. Optionally opens a page when tapped.
					</p>
					<div className="mt-3 grid gap-3 sm:grid-cols-[6rem_1fr]">
						<Field label="Emoji">
							<input
								className={inputClass}
								value={toast.emoji}
								maxLength={16}
								onChange={(e) => setToast({ ...toast, emoji: e.target.value })}
							/>
						</Field>
						<Field label="Title">
							<input
								className={inputClass}
								value={toast.title}
								maxLength={60}
								placeholder="Nick Fury wants to know your location"
								onChange={(e) => setToast({ ...toast, title: e.target.value })}
							/>
						</Field>
						<div className="sm:col-span-2">
							<Field label="Message (optional)">
								<input
									className={inputClass}
									value={toast.body}
									maxLength={140}
									onChange={(e) => setToast({ ...toast, body: e.target.value })}
								/>
							</Field>
						</div>
						<div className="sm:col-span-2">
							<Field label="Opens (optional, a page in the app)">
								<input
									className={inputClass}
									value={toast.url}
									maxLength={200}
									placeholder="/catalog"
									onChange={(e) => setToast({ ...toast, url: e.target.value })}
								/>
							</Field>
						</div>
					</div>
					<Button
						className="mt-4"
						disabled={busy || !toast.title.trim() || !toast.emoji.trim()}
						onClick={() =>
							void send({
								kind: "toast",
								emoji: toast.emoji,
								title: toast.title,
								body: toast.body,
								url: appPath(toast.url),
							})
						}
					>
						Send pop-up
					</Button>
				</Card>
			</section>

			<section aria-labelledby="prank-effects">
				<SectionTitle id="prank-effects">Effects</SectionTitle>
				<div className="grid gap-3 sm:grid-cols-3">
					<Card>
						<p aria-hidden className="text-3xl">
							🫰
						</p>
						<h3 className="mt-1 font-semibold">Thanos snap</h3>
						<p className="text-sm text-muted">The app turns to dust for a few seconds.</p>
						<Button
							className="mt-3 w-full"
							disabled={busy}
							onClick={() => void send({ kind: "snap" })}
						>
							Snap
						</Button>
					</Card>
					<Card>
						<p aria-hidden className="text-3xl">
							🙃
						</p>
						<h3 className="mt-1 font-semibold">Upside down</h3>
						<Choice
							label="For"
							options={FLIP_SECONDS}
							value={seconds}
							onChange={setSeconds}
							format={(v) => `${v} s`}
						/>
						<Button
							className="mt-3 w-full"
							disabled={busy}
							onClick={() => void send({ kind: "flip", seconds })}
						>
							Flip
						</Button>
					</Card>
					<Card>
						<p aria-hidden className="text-3xl">
							🔒
						</p>
						<h3 className="mt-1 font-semibold">Fake paywall</h3>
						<p className="text-sm text-muted">
							"You've used your 3 free watches." Upgrading plays a sad trombone.
						</p>
						<Button
							className="mt-3 w-full"
							disabled={busy}
							onClick={() => void send({ kind: "paywall" })}
						>
							Send paywall
						</Button>
					</Card>
				</div>
			</section>

			<Card>
				<h2 className="font-semibold">Called off</h2>
				<p className="text-sm text-muted">
					Stops repeating ads, turns the app back the right way up and closes any open ad or
					paywall.
				</p>
				<Button
					variant="danger"
					className="mt-3"
					disabled={busy}
					onClick={() => void send({ kind: "stop" })}
				>
					Stop everything
				</Button>
			</Card>
		</div>
	);
}
