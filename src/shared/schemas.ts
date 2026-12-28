// zod request schemas, validated by the Worker. Kept apart from api.ts so the SPA,
// which only needs the types and constants there, doesn't bundle zod.
import { z } from "zod";
import {
	CATCH_UP_MAX,
	CHAT_MESSAGE_MAX,
	CHAT_REACTIONS,
	DISCORD_EVENTS,
	DISCORD_WEBHOOK_PATTERN,
	GROUP_NAME_MAX,
	NOTE_MAX,
	PICK_KINDS,
	PICK_MODES,
	POLL_OPTIONS_MAX,
	REVIEW_MAX,
	RSVP_CHOICES,
	TIERS,
	isFranchise,
	NOTICE_KINDS,
} from "./api.ts";
import type { Franchise } from "./api.ts";
import { AD_DURATIONS, AD_PRESET_IDS, AD_REPEATS, FLIP_SECONDS } from "./pranks.ts";
import { QUIZ_MODES, QUIZ_ROUNDS, QUIZ_SECONDS, QUIZ_SOURCES } from "./quiz.ts";

// Words that are pages of their own under /lists/ and /tiers/, so they can't be usernames.
export const RESERVED_USERNAMES: ReadonlyArray<string> = ["group", "pick", "polls", "friends"];

export const usernameSchema = z
	.string()
	.trim()
	.toLowerCase()
	.regex(
		/^[a-z0-9][a-z0-9_.-]{2,23}$/,
		"3–24 characters: letters, numbers, dot, dash or underscore",
	)
	.refine((u) => !RESERVED_USERNAMES.includes(u), "That name is taken by a page. Try another");

export const passwordSchema = z
	.string()
	.min(8, "At least 8 characters")
	.max(128, "At most 128 characters");

export const loginRequestSchema = z.object({
	username: z.string().trim().toLowerCase().min(1).max(24),
	password: z.string().min(1).max(128),
});

const tokenSchema = z.string().min(20).max(200);

export const invitePreviewSchema = z.object({ token: tokenSchema });

export const acceptInviteSchema = z.object({
	token: tokenSchema,
	// Required for new accounts; ignored for password resets (the username stays).
	username: usernameSchema.optional(),
	password: passwordSchema,
});

export const setupSchema = z.object({
	code: z.string().min(1).max(200),
	username: usernameSchema,
	password: passwordSchema,
});

export const changePasswordSchema = z.object({
	currentPassword: z.string().min(1).max(128),
	newPassword: passwordSchema,
});

export const createInviteSchema = z
	.object({
		// Placeholder profile to claim, e.g. "Lucas 🥬", so imported history carries over.
		userId: z.number().int().positive().optional(),
		displayName: z.string().trim().min(1).max(40).optional(),
		emoji: z.string().trim().min(1).max(16).optional(),
	})
	.refine((v) => v.userId !== undefined || v.displayName !== undefined, {
		message: "Pick a placeholder profile or give the new member a name",
		path: ["displayName"],
	});

export const updateRoleSchema = z.object({ role: z.enum(["admin", "member"]) });

export const importRowUpdateSchema = z.object({
	// Omit action to only change chronoOrder.
	action: z.enum(["confirm", "no_match", "reopen"]).optional(),
	tmdbId: z.number().int().positive().optional(),
	chronoOrder: z.number().int().positive().nullable().optional(),
});

const isoDate = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
	.refine(
		(d) =>
			!Number.isNaN(Date.parse(`${d}T00:00:00Z`)) &&
			new Date(`${d}T00:00:00Z`).toISOString().startsWith(d),
		"Not a real date",
	);

export const watchTargetSchema = z.object({
	targetType: z.enum(["title", "season", "episode"]),
	targetId: z.number().int().positive(),
});
export type WatchTarget = z.infer<typeof watchTargetSchema>;

export const addWatchSchema = watchTargetSchema.extend({
	watchedOn: isoDate.nullable().optional(),
});

export const updateWatchSchema = z.object({ watchedOn: isoDate.nullable() });

/** Something you can rate or rank: a movie / One-Shot / special, or a show's season. */
export const opinionTargetSchema = z.object({
	targetType: z.enum(["title", "season"]),
	targetId: z.number().int().positive(),
});
export type OpinionTarget = z.infer<typeof opinionTargetSchema>;

// Catch-up: log several things at once (undated), e.g. later seasons the old list never tracked.
export const catchUpSchema = z.object({
	targets: z
		.array(opinionTargetSchema)
		.min(1)
		.max(CATCH_UP_MAX)
		.refine((ts) => new Set(ts.map((t) => `${t.targetType}:${t.targetId}`)).size === ts.length, {
			message: "Each item can only be picked once",
		}),
});

export const onboardingSchema = z.object({ hidden: z.boolean() });

// One emoji (a single sequence, skin tones and flags included).
export const emojiSchema = z
	.string()
	.trim()
	.min(1)
	.max(16)
	.refine(
		(v) =>
			/^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|\u200d|\ufe0f|\u20e3)+$/u.test(v) &&
			/[\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(v),
		{ message: "Pick an emoji" },
	);

// A member's own name and emoji.
export const profileSchema = z
	.object({
		displayName: z.string().trim().min(1).max(40).optional(),
		emoji: emojiSchema.optional(),
	})
	.refine((v) => v.displayName !== undefined || v.emoji !== undefined, {
		message: "Nothing to change",
	});

export const ratingSchema = opinionTargetSchema.extend({
	// Half-star steps: 1 = ½ star … 10 = 5 stars.
	stars: z.number().int().min(1).max(10),
	review: z.string().trim().max(REVIEW_MAX).nullable().optional(),
	hasSpoilers: z.boolean().optional(),
});

export const saveTiersSchema = z.object({
	// The whole list, in order within each tier. Anything left out goes back to the tray.
	entries: z.array(opinionTargetSchema.extend({ tier: z.enum(TIERS) })).max(1000),
});

export const addListItemSchema = opinionTargetSchema.extend({
	list: z.enum(["group", "mine"]),
	note: z.string().trim().max(NOTE_MAX).nullable().optional(),
});

export const listNoteSchema = z.object({ note: z.string().trim().max(NOTE_MAX).nullable() });

export const listOrderSchema = z.object({
	// Every item id of the list, in the new order.
	itemIds: z.array(z.number().int().positive()).max(1000),
});

export const createPollSchema = z.object({
	question: z.string().trim().min(1, "Ask something").max(140),
	options: z.array(opinionTargetSchema).min(2, "Pick at least two").max(POLL_OPTIONS_MAX),
	// When voting ends (ms since epoch, UTC). Null: closed by hand.
	closesAt: z.number().int().positive().nullable().optional(),
});

export const voteSchema = z.object({ optionId: z.number().int().positive() });

const partyFields = {
	scheduledAt: z.number().int().positive(),
	location: z.string().trim().max(120).nullable().optional(),
	notes: z.string().trim().max(1000).nullable().optional(),
};

export const createPartySchema = opinionTargetSchema.extend({
	...partyFields,
	pollId: z.number().int().positive().nullable().optional(),
});

export const updatePartySchema = z.object({
	scheduledAt: partyFields.scheduledAt.optional(),
	location: partyFields.location,
	notes: partyFields.notes,
});

export const rsvpSchema = z.object({ status: z.enum(RSVP_CHOICES) });

export const completePartySchema = z.object({
	attendees: z.array(z.number().int().positive()).max(100),
	// The party's date in the host's time zone; attendees' watches are logged on it.
	watchedOn: isoDate,
});

export const discordSettingsSchema = z.object({
	// Omit to keep the current webhook; null removes it.
	webhookUrl: z
		.string()
		.trim()
		.regex(
			DISCORD_WEBHOOK_PATTERN,
			"Paste a Discord webhook URL (https://discord.com/api/webhooks/…)",
		)
		.nullable()
		.optional(),
	events: z.array(z.enum(DISCORD_EVENTS)).max(DISCORD_EVENTS.length),
});

const tmdbTypeSchema = z.enum(["movie", "tv"]);

export const linkTmdbSchema = z.object({
	// null unlinks the title.
	tmdb: z.object({ type: tmdbTypeSchema, id: z.number().int().positive() }).nullable(),
});

export const editTitleSchema = z
	.object({
		name: z.string().trim().min(1).max(120),
		franchise: z.enum(["MCU", "Fox", "Sony", "Netflix", "Other"]),
		releaseOrder: z.number().int().min(1).max(10_000),
		chronoOrder: z.number().int().min(1).max(10_000).nullable(),
		// Linked titles take these from TMDB on the next sync.
		releaseDate: isoDate.nullable(),
		status: z.enum(["released", "upcoming"]),
	})
	.partial()
	.refine((v) => Object.keys(v).length > 0, "Nothing to change");

export const addTitleSchema = z.object({
	tmdbType: tmdbTypeSchema,
	tmdbId: z.number().int().positive(),
	kind: z.enum(["movie", "show", "one_shot", "special"]),
	franchise: z.enum(["MCU", "Fox", "Sony", "Netflix", "Other"]),
	name: z.string().trim().min(1).max(120),
	// From the search result, so the status is right even before the first sync.
	releaseDate: isoDate.nullable(),
});

export const syncRequestSchema = z.object({
	// Mark every linked title as due first ("Refresh everything").
	force: z.boolean().optional(),
});

// ---------- Live quiz ----------

const oneOf = (values: ReadonlyArray<number>) =>
	z
		.number()
		.int()
		.refine((v) => values.includes(v), `One of ${values.join(", ")}`);

export const newQuizSchema = z.object({
	mode: z.enum(QUIZ_MODES),
	rounds: oneOf(QUIZ_ROUNDS),
	seconds: oneOf(QUIZ_SECONDS),
	sources: z
		.array(z.enum(QUIZ_SOURCES))
		.min(1, "Pick at least one kind of question")
		.transform((list) => [...new Set(list)]),
});

/** Messages a player sends over the game's WebSocket. */
export const quizClientMessageSchema = z.discriminatedUnion("type", [
	z.object({ type: z.literal("team"), team: z.union([z.literal(0), z.literal(1)]) }),
	z.object({ type: z.literal("shuffle") }),
	z.object({ type: z.literal("start") }),
	z.object({
		type: z.literal("answer"),
		index: z.number().int().min(0),
		choice: z.number().int().min(0).max(3),
	}),
	z.object({ type: z.literal("rematch") }),
]);

export const quizQuestionSchema = z.object({
	prompt: z.string().trim().min(5).max(300),
	// The right answer first, then 1–3 wrong ones.
	choices: z
		.array(z.string().trim().min(1).max(120))
		.min(2)
		.max(4)
		.refine(
			(c) => new Set(c.map((x) => x.toLowerCase())).size === c.length,
			"Answers must all be different",
		),
	explanation: z
		.string()
		.trim()
		.max(300)
		.nullable()
		.transform((v) => v || null),
	active: z.boolean(),
});

/** GET /api/pick: who's watching (member ids, comma-separated) and what kind of night it is. */
export const pickQuerySchema = z.object({
	with: z
		.string()
		.regex(/^\d+(,\d+)*$/, "Pick who's watching")
		.transform((s) => [...new Set(s.split(",").map(Number))])
		.pipe(z.array(z.number().int().positive()).min(1).max(20)),
	mode: z.enum(PICK_MODES).default("fresh"),
	kind: z.enum(PICK_KINDS).default("movies"),
	franchise: z
		.custom<Franchise>((v) => typeof v === "string" && isFranchise(v), "Unknown franchise")
		.optional(),
	max: z.coerce.number().int().min(30).max(1200).optional(),
});

const chatItemSchema = z.object({
	targetType: z.enum(["title", "season"]),
	targetId: z.number().int().positive(),
});

export const chatPostSchema = z
	.object({
		body: z.string().trim().max(CHAT_MESSAGE_MAX, `At most ${CHAT_MESSAGE_MAX} characters`),
		spoiler: z.boolean().optional(),
		item: chatItemSchema.nullable().optional(),
	})
	.refine((m) => m.body.length > 0 || m.item, { message: "Write something", path: ["body"] });

export const chatEditSchema = z.object({
	body: z
		.string()
		.trim()
		.min(1, "Write something")
		.max(CHAT_MESSAGE_MAX, `At most ${CHAT_MESSAGE_MAX} characters`),
	spoiler: z.boolean().optional(),
});

export const chatReactSchema = z.object({ emoji: z.enum(CHAT_REACTIONS), on: z.boolean() });

export const chatReadSchema = z.object({ lastId: z.number().int().nonnegative() });

export const chatPageSchema = z.object({ before: z.coerce.number().int().positive().optional() });

// ---------- Friend groups & friends ----------

export const newGroupSchema = z.object({
	name: z.string().trim().min(1).max(GROUP_NAME_MAX),
	emoji: emojiSchema.optional(),
});

export const editGroupSchema = z
	.object({
		name: z.string().trim().min(1).max(GROUP_NAME_MAX).optional(),
		emoji: emojiSchema.optional(),
	})
	.refine((v) => v.name !== undefined || v.emoji !== undefined, { message: "Nothing to change" });

export const groupRoleSchema = z.object({ role: z.enum(["admin", "member"]) });

// A group admin's invite link: an optional name and emoji for the new member's profile.
export const groupInviteSchema = z.object({
	displayName: z.string().trim().min(1).max(40).optional(),
	emoji: emojiSchema.optional(),
});

export const groupAddSchema = z.object({ userId: z.number().int().positive() });

export const friendRequestSchema = z.object({
	username: z.string().trim().toLowerCase().min(1).max(24),
});

export const joinGroupSchema = z.object({ token: z.string().min(16).max(128) });

// ---------- Push notifications ----------

const pushKey = (bytes: number) =>
	z
		.string()
		.regex(/^[\w-]+={0,2}$/)
		.refine((s) => Math.floor((s.replace(/=+$/, "").length * 3) / 4) === bytes, "Bad key length");

export const pushSubscribeSchema = z.object({
	endpoint: z.url({ protocol: /^https$/ }).max(2000),
	keys: z.object({ p256dh: pushKey(65), auth: pushKey(16) }),
	label: z.string().trim().max(60).optional(),
});

export const pushEndpointSchema = z.object({ endpoint: z.string().max(2000) });

export const pushPrefsSchema = z.partialRecord(z.enum(NOTICE_KINDS), z.boolean());

export const presenceSchema = z.object({ hidden: z.boolean() });

// ---------- Pranks (the site owner's prank screen) ----------

const prankText = (max: number) => z.string().trim().min(1).max(max);
const prankOption = (values: ReadonlyArray<number>) =>
	z.number().refine((n) => values.includes(n), { message: "Not an option" });

export const prankSchema = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("ad"),
		preset: z.enum([...AD_PRESET_IDS, "random"]).nullable(),
		custom: z
			.object({
				emoji: emojiSchema,
				title: prankText(80),
				body: prankText(160),
				cta: prankText(24),
			})
			.nullable(),
		every: prankOption(AD_REPEATS),
		minutes: prankOption(AD_DURATIONS),
	}),
	z.object({
		kind: z.literal("toast"),
		emoji: emojiSchema,
		title: prankText(60),
		body: z.string().trim().max(140),
		// A page in the app, never another site.
		url: z
			.string()
			.trim()
			.max(200)
			.regex(/^\/(?!\/)[^\s\\]*$/, { message: "Use a page in the app, like /catalog" })
			.nullable(),
	}),
	z.object({ kind: z.literal("snap") }),
	z.object({ kind: z.literal("flip"), seconds: prankOption(FLIP_SECONDS) }),
	z.object({ kind: z.literal("paywall") }),
	z.object({ kind: z.literal("stop") }),
]);

export const prankSendSchema = z.object({
	to: z.array(z.number().int().positive()).min(1).max(50),
	prank: prankSchema,
});
