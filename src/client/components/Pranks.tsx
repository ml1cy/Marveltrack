// What a prank from the owner's prank screen looks like on the receiving end: fake ads (with a
// close button that dodges the first tap), a fake upgrade screen with a sad trombone, a Thanos
// snap, and the app turning upside down. Custom pop-ups go through Toasts. Nothing is stored:
// reloading the page ends any of them.

import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import type { AdContent } from "../../shared/pranks.ts";
import { adFor } from "../../shared/pranks.ts";
import { useChatLive } from "../chat/live.tsx";
import { isFocusable, trapTab } from "./items.tsx";

const SNAP_MS = 6500;

export function PrankLayer() {
	const { subscribe } = useChatLive();
	const [ad, setAd] = useState<{ key: number; content: AdContent } | null>(null);
	const [paywall, setPaywall] = useState(false);
	const [snapped, setSnapped] = useState(false);
	const ads = useRef<ReturnType<typeof setInterval> | null>(null);
	const flip = useRef<ReturnType<typeof setTimeout> | null>(null);
	const snap = useRef<ReturnType<typeof setTimeout> | null>(null);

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
		document.documentElement.classList.remove("prank-flip");
	}, []);

	useEffect(
		() =>
			subscribe((event) => {
				if (event.type !== "prank") {
					return;
				}
				const p = event.prank;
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
					case "snap":
						if (snap.current !== null) {
							clearTimeout(snap.current);
						}
						setSnapped(true);
						document.documentElement.classList.add("prank-snap");
						snap.current = setTimeout(() => {
							document.documentElement.classList.remove("prank-snap");
							setSnapped(false);
							snap.current = null;
						}, SNAP_MS);
						break;
					case "flip":
						unflip();
						// Turn around the middle of what's on screen, not the middle of the page.
						document.documentElement.style.setProperty(
							"--prank-origin",
							`50% ${window.scrollY + window.innerHeight / 2}px`,
						);
						document.documentElement.classList.add("prank-flip");
						flip.current = setTimeout(unflip, p.seconds * 1000);
						break;
					case "stop":
						stopAds();
						unflip();
						setAd(null);
						setPaywall(false);
						break;
					case "toast":
						// Toasts shows these.
						break;
				}
			}),
		[subscribe, stopAds, unflip],
	);

	useEffect(
		() => () => {
			stopAds();
			unflip();
		},
		[stopAds, unflip],
	);

	return createPortal(
		<>
			{ad && <FakeAd key={ad.key} ad={ad.content} onClose={() => setAd(null)} />}
			{paywall && <FakePaywall onClose={() => setPaywall(false)} />}
			{snapped && (
				<p className="prank-snap-line pointer-events-none fixed inset-x-0 top-1/3 z-[70] px-6 text-center font-display text-3xl text-zinc-200">
					Mr. Stark… I don't feel so good.
				</p>
			)}
		</>,
		document.body,
	);
}

/**
 * A modal that takes the focus, keeps Tab inside, closes on Escape, and gives the focus back
 * when it closes. Returns refs for the dialog box and the button to focus first.
 */
function useDialog(onClose: () => void) {
	const box = useRef<HTMLDivElement>(null);
	const first = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		const opener = document.activeElement;
		first.current?.focus();
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				onClose();
			} else if (e.key === "Tab" && box.current) {
				trapTab(e, box.current);
			}
		};
		document.addEventListener("keydown", onKey);
		return () => {
			document.removeEventListener("keydown", onKey);
			if (isFocusable(opener) && opener.isConnected) {
				opener.focus({ preventScroll: true });
			}
		};
	}, [onClose]);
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
