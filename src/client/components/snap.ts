// The Thanos snap: what's on screen crumbles into drifting dust, bit by bit, then everything
// comes back. The page's own elements fade and blur in a random wave while specks in their
// colours (and a little ash) blow off to the right. Only the Web Animations API is used, so the
// global reduced-motion CSS doesn't cut it short; with reduced motion asked for, the app just
// fades out and back in.

// Light enough to see against the dark theme.
const ASH = ["#c9b79f", "#a8957d", "#e0d2bd", "#8f7d68", "#b5a189"];
const MAX_PIECES = 320;
const MAX_SPECKS = 1600;

/** When each part happens, in ms from the snap. */
export const SNAP = {
	lineIn: 0,
	dustFrom: 900,
	dustTo: 3200,
	lineOut: 4500,
	back: 4900,
	done: 5900,
};

const pick = (list: ReadonlyArray<string>): string =>
	list[Math.floor(Math.random() * list.length)] ?? "#6b5b4b";
const random = (min: number, max: number) => min + Math.random() * (max - min);

const visibleColour = (c: string) => c !== "" && c !== "transparent" && !/rgba\(.*,\s*0\)$/.test(c);

type Piece = { el: Element; rect: DOMRect; colour: string; surface: boolean };

/** What's on screen: text, pictures and controls, plus the panels and bars they sit on. */
function pieces(root: Element): Array<Piece> {
	const found: Array<Piece> = [];
	const width = window.innerWidth;
	const height = window.innerHeight;
	for (const el of root.querySelectorAll("*")) {
		if (el.closest("svg") !== el && el.closest("svg")) {
			// Inside an icon: the icon goes as one.
			continue;
		}
		const rect = el.getBoundingClientRect();
		if (
			rect.width * rect.height < 12 ||
			rect.bottom < 0 ||
			rect.top > height ||
			rect.right < 0 ||
			rect.left > width
		) {
			continue;
		}
		const style = getComputedStyle(el);
		if (style.visibility === "hidden" || style.display === "none" || style.opacity === "0") {
			continue;
		}
		const media = /^(IMG|SVG|svg|INPUT|TEXTAREA|SELECT|VIDEO|CANVAS)$/.test(el.tagName);
		const text = [...el.childNodes].some(
			(n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim() !== "",
		);
		const surface = visibleColour(style.backgroundColor);
		if (media || text) {
			found.push({ el, rect, colour: media ? pick(ASH) : style.color, surface: false });
		} else if (surface) {
			found.push({ el, rect, colour: style.backgroundColor, surface: true });
		}
	}
	// Too many to animate smoothly on a phone: keep a random selection (the root fade takes the
	// rest).
	while (found.length > MAX_PIECES) {
		found.splice(Math.floor(Math.random() * found.length), 1);
	}
	return found;
}

/**
 * Snaps the app away and brings it back. Returns a function that undoes it at once (another
 * snap, a stop, or leaving the page).
 */
export function snap(root: HTMLElement, reduced: boolean): () => void {
	// Each crumbling piece and speck; and the fade of the whole app.
	const bits: Array<Animation> = [];
	let whole: Animation;
	const dust = document.createElement("div");
	dust.setAttribute("aria-hidden", "true");
	dust.className = "pointer-events-none fixed inset-0 z-[75] overflow-hidden";
	document.body.append(dust);

	if (reduced) {
		whole = root.animate(
			[
				{ opacity: 1, offset: 0 },
				{ opacity: 0, offset: SNAP.dustFrom / SNAP.done },
				{ opacity: 0, offset: SNAP.back / SNAP.done },
				{ opacity: 1, offset: 1 },
			],
			{ duration: SNAP.done, fill: "both" },
		);
	} else {
		const found = pieces(root);
		const specksFor = (p: Piece) => Math.min(24, Math.max(3, (p.rect.width * p.rect.height) / 450));
		const scale = Math.min(
			1,
			MAX_SPECKS /
				Math.max(
					1,
					found.reduce((n, p) => n + specksFor(p), 0),
				),
		);
		const span = SNAP.dustTo - SNAP.dustFrom - 900;
		for (const p of found) {
			// Text and pictures crumble first, the panels they sat on after.
			const delay = SNAP.dustFrom + (p.surface ? random(0.55, 1) : random(0, 0.75)) * span;
			const inline = getComputedStyle(p.el).display === "inline";
			bits.push(
				p.el.animate(
					[
						{ opacity: 1, filter: "blur(0)", transform: "none" },
						{
							opacity: 0,
							filter: "blur(4px)",
							transform: inline ? "none" : `translate(${random(12, 36)}px, ${random(-18, 4)}px)`,
						},
					],
					{ delay, duration: random(700, 1000), easing: "ease-in", fill: "forwards" },
				),
			);
			const count = Math.round(specksFor(p) * scale);
			for (let i = 0; i < count; i++) {
				const speck = document.createElement("span");
				const size = random(2, 5);
				const x = random(Math.max(0, p.rect.left), Math.min(window.innerWidth, p.rect.right));
				const y = random(Math.max(0, p.rect.top), Math.min(window.innerHeight, p.rect.bottom));
				speck.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:${size}px;height:${size}px;border-radius:50%;background:${Math.random() < 0.55 ? p.colour : pick(ASH)};opacity:0`;
				dust.append(speck);
				bits.push(
					speck.animate(
						[
							{ opacity: 0, transform: "translate(0, 0) scale(1)" },
							{ opacity: 1, offset: 0.08 },
							{
								opacity: 0,
								transform: `translate(${random(70, 280)}px, ${random(-150, 30)}px) scale(${random(0.2, 0.6)})`,
							},
						],
						{
							delay: delay + random(0, 450),
							duration: random(1300, 2600),
							easing: "cubic-bezier(0.2, 0.6, 0.4, 1)",
							fill: "both",
						},
					),
				);
			}
		}
		// Whatever wasn't picked (or was drawn since) goes with the last of the dust, and it all
		// comes back at the end.
		whole = root.animate(
			[
				{ opacity: 1, offset: 0 },
				{ opacity: 1, offset: (SNAP.dustTo - 300) / SNAP.done },
				{ opacity: 0, offset: SNAP.dustTo / SNAP.done },
				{ opacity: 0, offset: SNAP.back / SNAP.done },
				{ opacity: 1, offset: 1 },
			],
			{ duration: SNAP.done, fill: "both" },
		);
	}

	// The pieces stay faded until the root has faded over them; then they're put back, out of
	// sight, and the root fades everything back in.
	const putBack = () => {
		for (const a of bits) {
			a.cancel();
		}
		dust.remove();
	};
	const restore = setTimeout(putBack, SNAP.back - 50);
	const finished = setTimeout(() => whole.cancel(), SNAP.done + 50);
	return () => {
		clearTimeout(restore);
		clearTimeout(finished);
		putBack();
		whole.cancel();
	};
}
