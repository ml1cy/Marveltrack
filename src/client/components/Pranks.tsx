// What a prank from the owner's prank screen looks like on the receiving end: fake ads (with a
// close button that dodges the first tap), a fake upgrade screen with a sad trombone, a Thanos
// snap, and the app turning upside down. Custom pop-ups go through Toasts. Nothing is stored:
// reloading the page ends any of them.

import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import type { AdContent, Prank } from "../../shared/pranks.ts";
import { adFor } from "../../shared/pranks.ts";
import { useChatLive } from "../chat/live.tsx";
import { isFocusable, trapTab } from "./items.tsx";
import { SNAP, snap } from "./snap.ts";

type Timer = ReturnType<typeof setTimeout>;

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function PrankLayer() {
	const { subscribe } = useChatLive();
	const [ad, setAd] = useState<{ key: number; content: AdContent } | null>(null);
	const [paywall, setPaywall] = useState(false);
	const [line, setLine] = useState<number | null>(null);
	const ads = useRef<ReturnType<typeof setInterval> | null>(null);
	const flip = useRef<Timer | null>(null);
	const unsnap = useRef<(() => void) | null>(null);
	// A snap or flip that arrived while the app was in the background waits until it's back on
	// screen, so it isn't over before anyone sees it.
	const held = useRef<Map<string, Prank>>(new Map());

	const stopAds = useCallback(() => {
		if (ads.current !== null) {
			clearInterval(ads.current);
			ads.current = null;
		}
	}, []);
	const unflip = useCallback(() => {
		if (flip.current !== null) {
			clearTimeout(flip.current);
			flip.current = null;
		}
		const html = document.documentElement;
		if (html.classList.contains("prank-flip")) {
			// The body was the scroller while upside down: hand its position back to the window.
			const y = document.body.scrollTop;
			html.classList.remove("prank-flip");
			window.scrollTo(0, y);
		}
	}, []);
	const endSnap = useCallback(() => {
		unsnap.current?.();
		unsnap.current = null;
		setLine(null);
	}, []);

	const run = useCallback(
		(p: Prank) => {
			if ((p.kind === "snap" || p.kind === "flip") && document.visibilityState !== "visible") {
				held.current.set(p.kind, p);
				return;
			}
			switch (p.kind) {
				case "ad": {
					stopAds();
					const show = () => setAd({ key: Date.now(), content: adFor(p, Math.random) });
					show();
					if (p.every > 0) {
						const until = Date.now() + p.minutes * 60_000;
						ads.current = setInterval(() => {
							if (Date.now() > until) {
								stopAds();
							} else if (document.visibilityState === "visible") {
								show();
							}
						}, p.every * 1000);
					}
					break;
				}
				case "paywall":
					setPaywall(true);
					break;
				case "snap": {
					endSnap();
					const root = document.getElementById("root");
					if (root) {
						const undo = snap(root, reducedMotion());
						const over = setTimeout(endSnap, SNAP.done + 100);
						unsnap.current = () => {
							clearTimeout(over);
							undo();
						};
						setLine(Date.now());
					}
					break;
				}
				case "flip":
					{
						unflip();
						// Upside down, the page turns as one box the size of the screen (see styles.css),
						// so the bars stay where they are and scrolling still works, backwards.
						const y = window.scrollY;
						document.documentElement.classList.add("prank-flip");
						document.body.scrollTop = y;
						flip.current = setTimeout(unflip, p.seconds * 1000);
					}
					break;
				case "stop":
					held.current.clear();
					stopAds();
					unflip();
					endSnap();
					setAd(null);
					setPaywall(false);
					break;
				case "toast":
					// Toasts shows these.
					break;
			}
		},
		[stopAds, unflip, endSnap],
	);

	useEffect(
		() =>
			subscribe((event) => {
				if (event.type === "prank") {
					run(event.prank);
				}
			}),
		[subscribe, run],
	);

	useEffect(() => {
		const onShow = () => {
			if (document.visibilityState === "visible" && held.current.size > 0) {
				const waiting = [...held.current.values()];
				held.current.clear();
				for (const p of waiting) {
					run(p);
				}
			}
		};
		document.addEventListener("visibilitychange", onShow);
		return () => document.removeEventListener("visibilitychange", onShow);
	}, [run]);

	useEffect(
		() => () => {
			stopAds();
			unflip();
			endSnap();
		},
		[stopAds, unflip, endSnap],
	);

	const closeAd = useCallback(() => setAd(null), []);
	const closePaywall = useCallback(() => setPaywall(false), []);

	return createPortal(
		<>
			{ad && <FakeAd key={ad.key} ad={ad.content} onClose={closeAd} />}
			{paywall && <FakePaywall onClose={closePaywall} />}
			{line !== null && <SnapLine key={line} />}
		</>,
		document.body,
	);
}

/** "Mr. Stark… I don't feel so good.", over the crumbling app. */
function SnapLine() {
	const ref = useRef<HTMLParagraphElement>(null);
	useEffect(() => {
		const end = SNAP.lineOut + 600;
		const animation = ref.current?.animate(
			[
				{ opacity: 0, offset: 0 },
				{ opacity: 1, offset: 500 / end },
				{ opacity: 1, offset: SNAP.lineOut / end },
				{ opacity: 0, offset: 1 },
			],
			{ duration: end, fill: "both" },
		);
		return () => animation?.cancel();
	}, []);
	return (
		<p
			ref={ref}
			role="status"
			className="pointer-events-none fixed inset-x-0 top-1/2 z-[76] -translate-y-1/2 px-6 text-center font-display text-3xl text-zinc-100 [text-shadow:0_2px_12px_#000,0_0_4px_#000]"
		>
			Mr. Stark… I don't feel so good.
		</p>
	);
}

// The open prank dialogs, newest last: only the top one answers Escape and Tab, and the focus goes
// back to where it was before the first one opened once the last one closes.
const stack: Array<HTMLElement> = [];
let returnFocus: Element | null = null;

/**
 * A modal that takes the focus, keeps Tab inside, closes on Escape, and gives the focus back
 * when it closes. Returns refs for the dialog box and the button to focus first.
 */
function useDialog(onClose: () => void) {
	const box = useRef<HTMLDivElement>(null);
	const first = useRef<HTMLButtonElement>(null);
	const close = useRef(onClose);
	useEffect(() => {
		close.current = onClose;
	}, [onClose]);
	useEffect(() => {
		const me = box.current;
		if (!me) {
			return;
		}
		// (When one ad replaces another, the focus is on nothing for a moment: keep the first.)
		const active = document.activeElement;
		if (stack.length === 0 && active && active !== document.body) {
			returnFocus = active;
		}
		stack.push(me);
		first.current?.focus();
		const onKey = (e: KeyboardEvent) => {
			if (stack.at(-1) !== me) {
				return;
			}
			if (e.key === "Escape") {
				close.current();
			} else if (e.key === "Tab") {
				trapTab(e, me);
			}
		};
		document.addEventListener("keydown", onKey);
		return () => {
			document.removeEventListener("keydown", onKey);
			stack.splice(stack.indexOf(me), 1);
			// Wait a moment: a new ad may be replacing this one.
			setTimeout(() => {
				const top = stack.at(-1);
				if (top) {
					if (!top.contains(document.activeElement)) {
						top.querySelector<HTMLElement>("button")?.focus();
					}
				} else if (isFocusable(returnFocus) && returnFocus.isConnected) {
					returnFocus.focus({ preventScroll: true });
					returnFocus = null;
				}
			}, 0);
		};
	}, []);
	return { box, first };
}

// Where the close button runs to, one corner after another.
const DODGE = ["top-3 left-3", "bottom-3 left-3", "bottom-3 right-3", "top-3 right-3"];

function FakeAd({ ad, onClose }: { ad: AdContent; onClose: () => void }) {
	const [dodges, setDodges] = useState(0);
	const [clicked, setClicked] = useState(false);
	const { box, first: close } = useDialog(onClose);
	// Set when a press made the button jump, so the click that follows it is ignored.
	const swallow = useRef(false);

	// The first tap or click on ✕ makes it jump away; the keyboard always works.
	const dodge = (e: ReactPointerEvent) => {
		swallow.current = dodges < 1;
		if (swallow.current) {
			e.preventDefault();
			setDodges((n) => n + 1);
		}
	};
	useEffect(() => {
		if (!clicked) {
			return;
		}
		const timer = setTimeout(onClose, 1400);
		return () => clearTimeout(timer);
		// onClose is stable (useCallback in PrankLayer).
	}, [clicked, onClose]);

	return (
		<div className="fixed inset-0 z-[80] grid place-items-center bg-black/70 p-4">
			<div
				ref={box}
				role="dialog"
				aria-modal="true"
				aria-labelledby="prank-ad-title"
				className="prank-pop relative w-full max-w-sm overflow-hidden rounded-2xl border-2 border-gold bg-gradient-to-b from-panel-2 to-ink p-6 pt-10 text-center shadow-2xl shadow-black"
			>
				<span className="absolute top-3 left-1/2 -translate-x-1/2 rounded bg-gold px-1.5 py-0.5 text-[11px] font-bold text-ink">
					Sponsored
				</span>
				<button
					ref={close}
					type="button"
					aria-label="Close ad"
					onPointerDown={dodge}
					onClick={() => {
						if (swallow.current) {
							swallow.current = false;
						} else {
							onClose();
						}
					}}
					className={`absolute grid size-9 place-items-center rounded-full border border-line bg-ink text-sm text-muted transition-all duration-150 hover:text-white ${DODGE[(dodges + 3) % 4]}`}
				>
					<span aria-hidden>✕</span>
				</button>
				<p aria-hidden className="text-6xl">
					{ad.emoji}
				</p>
				<h2 id="prank-ad-title" className="mt-3 text-xl font-bold text-white">
					{ad.title}
				</h2>
				<p className="mt-2 text-sm text-zinc-300">{ad.body}</p>
				<button
					type="button"
					onClick={() => setClicked(true)}
					className="mt-5 inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-hero px-4 text-base font-bold text-white hover:bg-hero-dark"
				>
					{clicked ? "😏 Nice try" : ad.cta}
				</button>
			</div>
		</div>
	);
}

/** A descending "wah wah wah wahhh", made on the spot (no sound file). */
function sadTrombone() {
	try {
		const audio = new AudioContext();
		const notes = [
			{ f: 293.7, at: 0, len: 0.42 },
			{ f: 277.2, at: 0.45, len: 0.42 },
			{ f: 261.6, at: 0.9, len: 0.42 },
			{ f: 246.9, at: 1.35, len: 1.3 },
		];
		const filter = audio.createBiquadFilter();
		filter.type = "lowpass";
		filter.frequency.value = 1100;
		filter.connect(audio.destination);
		for (const n of notes) {
			const osc = audio.createOscillator();
			const gain = audio.createGain();
			osc.type = "sawtooth";
			osc.frequency.value = n.f;
			const start = audio.currentTime + n.at;
			gain.gain.setValueAtTime(0, start);
			gain.gain.linearRampToValueAtTime(0.18, start + 0.04);
			gain.gain.setValueAtTime(0.18, start + n.len - 0.1);
			gain.gain.linearRampToValueAtTime(0, start + n.len);
			if (n.len > 1) {
				// The last note wobbles.
				const lfo = audio.createOscillator();
				const depth = audio.createGain();
				lfo.frequency.value = 6;
				depth.gain.value = 6;
				lfo.connect(depth).connect(osc.frequency);
				lfo.start(start);
				lfo.stop(start + n.len);
			}
			osc.connect(gain).connect(filter);
			osc.start(start);
			osc.stop(start + n.len);
		}
		setTimeout(() => void audio.close(), 3500);
	} catch {
		// No audio: the joke still lands.
	}
}

function FakePaywall({ onClose }: { onClose: () => void }) {
	const [revealed, setRevealed] = useState(false);
	const { box, first } = useDialog(onClose);
	return (
		<div className="fixed inset-0 z-[80] grid place-items-center bg-black/80 p-4">
			<div
				ref={box}
				role="dialog"
				aria-modal="true"
				aria-labelledby="prank-paywall-title"
				className="prank-pop w-full max-w-sm rounded-2xl border border-line bg-panel p-6 text-center shadow-2xl shadow-black"
			>
				{revealed ? (
					<>
						<p aria-hidden className="text-6xl">
							🙃
						</p>
						<h2 id="prank-paywall-title" className="mt-3 text-xl font-bold">
							Gotcha
						</h2>
						<p className="mt-2 text-sm text-zinc-300">
							It's free. It was always free. Nothing was charged.
						</p>
						<button
							ref={first}
							type="button"
							onClick={onClose}
							className="mt-5 inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-line bg-panel-2 px-4 font-semibold"
						>
							Close
						</button>
					</>
				) : (
					<>
						<p aria-hidden className="text-5xl">
							🔒
						</p>
						<h2 id="prank-paywall-title" className="mt-3 text-xl font-bold">
							You've used your 3 free watches this month
						</h2>
						<p className="mt-2 text-sm text-zinc-300">
							Upgrade to Marvel Tracker Ultra to keep logging, rating and seeing who's watched what.
						</p>
						<div className="mt-4 rounded-xl border border-gold/60 bg-gold/10 p-3 text-left text-sm">
							<p className="font-bold text-gold">Ultra · $49.99 a month</p>
							<ul className="mt-1 space-y-0.5 text-zinc-300">
								<li>✓ Unlimited watches</li>
								<li>✓ Ratings above 3 stars</li>
								<li>✓ See the end of Endgame</li>
							</ul>
						</div>
						<button
							ref={first}
							type="button"
							onClick={() => {
								sadTrombone();
								setRevealed(true);
							}}
							className="mt-5 inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-hero px-4 text-base font-bold text-white hover:bg-hero-dark"
						>
							Unlock Endgame
						</button>
						<button
							type="button"
							onClick={onClose}
							className="mt-2 min-h-10 w-full text-sm text-muted underline"
						>
							Maybe later
						</button>
					</>
				)}
			</div>
		</div>
	);
}
