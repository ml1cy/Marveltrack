// Pranks the site owner can send to people who have the app open (the prank screen, /pranks).
// They travel over the live hub and leave nothing behind: no rows, no pushes, no activity.

/** Fake ads. Parody copy only: no logos, no artwork. */
export const AD_PRESETS = [
	{
		id: "skrulls",
		emoji: "🦎",
		title: "Hot single Skrulls in your area",
		body: "They could be anyone. Literally anyone.",
		cta: "Meet them",
	},
	{
		id: "snap-diet",
		emoji: "🫰",
		title: "Lose 50% of your weight instantly",
		body: "Doctors hate him. Results permanent. Side effects include half of everything.",
		cta: "Snap now",
	},
	{
		id: "warranty",
		emoji: "🧤",
		title: "About your gauntlet's extended warranty",
		body: "We've been trying to reach you. All six stones covered, no questions asked.",
		cta: "Press 1",
	},
	{
		id: "worthy",
		emoji: "🔨",
		title: "Are you worthy? Take this 1-question quiz",
		body: "99.9% of people fail. Your ex passed.",
		cta: "Lift it",
	},
	{
		id: "vibranium",
		emoji: "🍳",
		title: "Vibranium cookware, 70% off",
		body: "Absorbs heat. Also absorbs gunfire. Dishwasher safe.",
		cta: "Shop now",
	},
	{
		id: "gamma",
		emoji: "🧪",
		title: "Gamma-ray tanning beds",
		body: "Get a healthy green glow in under ten minutes. Anger management sold separately.",
		cta: "Book a session",
	},
	{
		id: "spider",
		emoji: "🕷️",
		title: "Radioactive spider bites: 2 for 1",
		body: "Fully insured. Probably. Great power not guaranteed.",
		cta: "Get bitten",
	},
	{
		id: "tva",
		emoji: "⏳",
		title: "Final notice: your timeline payment is overdue",
		body: "Pay now to avoid pruning. Miss Minutes is standing by.",
		cta: "Pay timeline",
	},
	{
		id: "shawarma",
		emoji: "🌯",
		title: "Shawarma, now delivering to battle sites",
		body: "Rated #1 post-apocalypse meal by six out of six Avengers.",
		cta: "Order now",
	},
	{
		id: "variant",
		emoji: "🌀",
		title: "Earn $5,000 a day from home with your variant",
		body: "Your variant already signed up. Don't let them win again.",
		cta: "Join free",
	},
] as const;

export type AdPreset = (typeof AD_PRESETS)[number];
export type AdPresetId = AdPreset["id"];
export const AD_PRESET_IDS = AD_PRESETS.map((a) => a.id);

/** How often a fake ad comes back (0 = once), and for how long, in minutes. */
export const AD_REPEATS = [0, 30, 60] as const;
export const AD_DURATIONS = [2, 5, 10, 30] as const;
export const FLIP_SECONDS = [10, 30, 60] as const;

export type AdContent = { emoji: string; title: string; body: string; cta: string };

export type Prank =
	// A pop-up ad (a preset, a random one each time, or your own words); `every` seconds again,
	// for `minutes`, until a stop.
	| {
			kind: "ad";
			preset: AdPresetId | "random" | null;
			custom: AdContent | null;
			every: number;
			minutes: number;
	  }
	// A pop-up like the app's own, in your words; `url` is a page in the app.
	| { kind: "toast"; emoji: string; title: string; body: string; url: string | null }
	// Everything turns to dust, then comes back.
	| { kind: "snap" }
	// The app turns upside down for a while.
	| { kind: "flip"; seconds: number }
	// "You've used your free watches": a fake upgrade screen with a sad trombone.
	| { kind: "paywall" }
	// Ends repeating ads and a flip early.
	| { kind: "stop" };

export type PrankKind = Prank["kind"];

/** What arrives over the live hub: the prank plus an id, so a repeat doesn't stack up. */
export type PrankDelivery = Prank & { id: string };

/** Someone the owner can prank. */
export type PrankTarget = {
	id: number;
	username: string;
	displayName: string;
	emoji: string;
	/** The app is on their screen. */
	online: boolean;
	/** The app is open but in the background: pranks wait until they come back to it. */
	background: boolean;
	/** They hide their online status, so neither of the above is known. */
	hidden: boolean;
	/** The owner themselves, listed first so they can try a prank out. */
	you: boolean;
};

/** Who a prank reached. People who hide their status are only ever in `unknown`. */
export type PrankResult = {
	delivered: Array<number>;
	waiting: Array<number>;
	offline: Array<number>;
	unknown: Array<number>;
};

export function adFor(prank: Extract<Prank, { kind: "ad" }>, random: () => number): AdContent {
	if (prank.custom) {
		return prank.custom;
	}
	const preset = AD_PRESETS.find((a) => a.id === prank.preset);
	return preset ?? AD_PRESETS[Math.floor(random() * AD_PRESETS.length)] ?? AD_PRESETS[0];
}
