// Request schemas and response types shared by the Worker and the SPA.
import { z } from "zod";

export const usernameSchema = z
	.string()
	.trim()
	.toLowerCase()
	.regex(
		/^[a-z0-9][a-z0-9_.-]{2,23}$/,
		"3–24 characters: letters, numbers, dot, dash or underscore",
	);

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

export type Role = "admin" | "member";

export type Me = {
	id: number;
	username: string | null;
	displayName: string;
	emoji: string;
	avatarUrl: string | null;
	role: Role;
};

export type AdminUser = Me & {
	claimed: boolean;
	importCode: string | null;
	pendingInvite: { id: number; kind: "invite" | "reset"; expiresAt: number } | null;
};

export type NewMemberInvite = {
	id: number;
	displayName: string | null;
	emoji: string | null;
	expiresAt: number;
};

export type InvitePreview = {
	kind: "invite" | "reset";
	displayName: string;
	emoji: string;
	// Set for password resets.
	username: string | null;
};

export type CreatedLink = { id: number; link: string; expiresAt: number };

export type ImportRowStatus =
	| "pending"
	| "matched"
	| "needs_review"
	| "confirmed"
	| "no_match"
	| "committed";

export type ImportCandidate = {
	id: number;
	name: string;
	date: string | null;
	posterPath: string | null;
	overview: string;
	score: number;
};

export type ImportRow = {
	rowNo: number;
	name: string;
	kind: "movie" | "show" | "one_shot" | "special";
	franchise: string;
	year: number | null;
	upcoming: boolean;
	seenBy: string;
	tmdbType: "movie" | "tv";
	tmdbId: number | null;
	confidence: number | null;
	candidates: Array<ImportCandidate> | null;
	status: ImportRowStatus;
	note: string | null;
	chronoOrder: number | null;
	titleId: number | null;
};

export type ImportSummary = {
	rows: Array<ImportRow>;
	counts: Record<ImportRowStatus, number>;
	tmdbConfigured: boolean;
};

export type BatchResult = { processed: number; remaining: number };

// ---------- Catalog & watching ----------

export type Kind = "movie" | "show" | "one_shot" | "special";
export type Franchise = "MCU" | "Fox" | "Sony" | "Netflix" | "Other";
export const FRANCHISES: ReadonlyArray<Franchise> = ["MCU", "Fox", "Sony", "Netflix", "Other"];
export const KINDS: ReadonlyArray<Kind> = ["movie", "show", "one_shot", "special"];
export const isFranchise = (v: unknown): v is Franchise => FRANCHISES.some((f) => f === v);
export const isKind = (v: unknown): v is Kind => KINDS.some((k) => k === v);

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

export type Member = {
	id: number;
	username: string | null;
	displayName: string;
	emoji: string;
	avatarUrl: string | null;
	role: Role;
	claimed: boolean;
};

/** Per-member watch state for one catalog row: watch count for titles, seasons watched for shows. */
export type Seen = Record<number, number>;

export type CatalogTitle = {
	id: number;
	slug: string;
	name: string;
	shortName: string | null;
	kind: Kind;
	franchise: Franchise;
	phase: number | null;
	releaseDate: string | null;
	runtimeMin: number | null;
	posterPath: string | null;
	releaseOrder: number;
	chronoOrder: number | null;
	status: "released" | "upcoming";
	tracked: boolean;
	// Shows only: seasons released so far (the denominator for `seen`).
	releasedSeasons: number;
	seen: Seen;
};

export type Catalog = { members: Array<Member>; titles: Array<CatalogTitle> };

export type WatchLogEntry = {
	id: number;
	watchedOn: string | null;
	source: "import" | "manual" | "party";
	createdAt: number;
};

export type MemberWatch = {
	userId: number;
	// Watch count (0 = not seen).
	count: number;
	// Seasons only: distinct episodes seen.
	episodesSeen?: number;
};

export type EpisodeDetail = {
	id: number;
	number: number;
	name: string | null;
	airDate: string | null;
	runtimeMin: number | null;
	// The viewer's own logs of this episode, and whether the season log covers it.
	myCount: number;
	myDated: boolean;
	watched: boolean;
};

export type SeasonDetail = {
	id: number;
	number: number;
	name: string | null;
	releaseDate: string | null;
	released: boolean;
	episodeCount: number;
	minutes: number;
	seen: Array<MemberWatch>;
	myLogs: Array<WatchLogEntry>;
	// Dated logs the viewer would lose by unchecking the season (season- and episode-level).
	myDatedLogs: number;
	episodes: Array<EpisodeDetail>;
	rating: RatingSummary;
	listed: Listed;
};

export type TitleDetail = {
	// Ratings for a non-show title; seasons carry their own.
	rating: RatingSummary | null;
	// Non-show titles: whether it's on the group queue / the viewer's list.
	listed: Listed | null;
	title: Omit<CatalogTitle, "seen" | "releasedSeasons"> & {
		saga: string | null;
		overview: string | null;
		tmdbId: number | null;
		tmdbType: "movie" | "tv" | null;
	};
	members: Array<Member>;
	// Non-show titles: everyone's watch counts, and the viewer's own logs.
	seen: Array<MemberWatch>;
	myLogs: Array<WatchLogEntry>;
	seasons: Array<SeasonDetail>;
};

export type Stats = {
	watched: number;
	total: number;
	percent: number;
	minutes: number;
	firstWatchMinutes: number;
};

export type RecentWatch = {
	id: number;
	targetType: "title" | "season";
	slug: string;
	name: string;
	posterPath: string | null;
	seasonNumber: number | null;
	watchedOn: string | null;
	source: "import" | "manual" | "party";
	createdAt: number;
};

export type Profile = {
	member: Member;
	stats: Stats;
	byFranchise: Array<Stats & { franchise: Franchise }>;
	recent: Array<RecentWatch>;
	importedCount: number;
	reviews: Array<ProfileReview>;
	ratingsCount: number;
	tiersPlaced: number;
	badges: Array<EarnedBadge>;
	streak: Streak;
};

// ---------- Ratings, reviews & tier lists ----------

export const TIERS = ["S", "A", "B", "C", "D", "F"] as const;
export type Tier = (typeof TIERS)[number];

/** Something you can rate or rank: a movie / One-Shot / special, or a show's season. */
export const opinionTargetSchema = z.object({
	targetType: z.enum(["title", "season"]),
	targetId: z.number().int().positive(),
});
export type OpinionTarget = z.infer<typeof opinionTargetSchema>;

export const REVIEW_MAX = 4000;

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

export type Review = {
	userId: number;
	stars: number;
	review: string | null;
	hasSpoilers: boolean;
	updatedAt: number;
};

export type RatingSummary = {
	average: number | null;
	count: number;
	// Whether the viewer has watched this target (reviews are blurred until they have).
	viewerWatched: boolean;
	mine: Review | null;
	// Everyone's ratings, newest first, the viewer's included.
	reviews: Array<Review>;
};

export type TierItem = OpinionTarget & {
	slug: string;
	name: string;
	seasonNumber: number | null;
	posterPath: string | null;
	franchise: Franchise;
	releaseOrder: number;
};

export type TierList = {
	member: Member;
	placed: Array<TierItem & { tier: Tier }>;
	// Own list only: watched items not placed yet.
	tray: Array<TierItem>;
};

export type GroupTierItem = TierItem & {
	tier: Tier;
	average: number; // S = 6 … F = 1
	spread: number; // standard deviation of the placements
	placements: Array<{ userId: number; tier: Tier }>;
};

export type GroupTierList = {
	members: Array<Member>;
	items: Array<GroupTierItem>;
	minPlacements: number;
};

export type ProfileReview = Review &
	OpinionTarget & {
		slug: string;
		name: string;
		seasonNumber: number | null;
		posterPath: string | null;
		viewerWatched: boolean;
	};

// ---------- Together: lists, polls & watch parties ----------

/** A rankable unit with what pickers and cards need, plus who has watched it. */
export type CatalogItem = TierItem & {
	kind: Kind;
	released: boolean;
	// Members who have watched it.
	seenBy: Array<number>;
};

export const NOTE_MAX = 200;

export const addListItemSchema = opinionTargetSchema.extend({
	list: z.enum(["group", "mine"]),
	note: z.string().trim().max(NOTE_MAX).nullable().optional(),
});

export const listNoteSchema = z.object({ note: z.string().trim().max(NOTE_MAX).nullable() });

export const listOrderSchema = z.object({
	// Every item id of the list, in the new order.
	itemIds: z.array(z.number().int().positive()).max(1000),
});

export type ListItem = {
	id: number;
	item: CatalogItem;
	note: string | null;
	addedBy: number | null;
	createdAt: number;
};

export type ListView = {
	// Null for a member's personal list that hasn't been created yet.
	id: number | null;
	kind: "group" | "personal";
	ownerId: number | null;
	name: string;
	items: Array<ListItem>;
};

export type Lists = { members: Array<Member>; group: ListView; personal: Array<ListView> };

/** Whether a target is on the group queue / the viewer's own list (title page buttons). */
export type Listed = { group: number | null; mine: number | null };

export const POLL_OPTIONS_MAX = 10;
export const POLL_MAX_DAYS = 30;

export const createPollSchema = z.object({
	question: z.string().trim().min(1, "Ask something").max(140),
	options: z.array(opinionTargetSchema).min(2, "Pick at least two").max(POLL_OPTIONS_MAX),
	// When voting ends (ms since epoch, UTC). Null: closed by hand.
	closesAt: z.number().int().positive().nullable().optional(),
});

export const voteSchema = z.object({ optionId: z.number().int().positive() });

export type PollOption = { id: number; item: CatalogItem; votes: Array<number> };

export type Poll = {
	id: number;
	question: string;
	createdBy: number | null;
	createdAt: number;
	closesAt: number | null;
	status: "open" | "closed";
	options: Array<PollOption>;
	myVote: number | null;
	winnerOptionId: number | null;
	// The winner was picked by option order among tied options.
	tied: boolean;
	// A party planned from this poll, if any.
	partyId: number | null;
	canManage: boolean;
};

export type Polls = { members: Array<Member>; open: Array<Poll>; closed: Array<Poll> };

export const RSVP_CHOICES = ["going", "maybe", "no"] as const;
export type RsvpStatus = (typeof RSVP_CHOICES)[number] | "attended";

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

export type Party = {
	id: number;
	hostId: number | null;
	item: CatalogItem;
	scheduledAt: number;
	location: string | null;
	notes: string | null;
	status: "planned" | "completed" | "cancelled";
	rsvps: Array<{ userId: number; status: RsvpStatus }>;
	myRsvp: RsvpStatus | null;
	pollId: number | null;
	completedAt: number | null;
	canManage: boolean;
};

export type Parties = { members: Array<Member>; upcoming: Array<Party>; past: Array<Party> };

export type HomeSummary = {
	members: Array<Member>;
	nextParty: Party | null;
	queue: Array<ListItem>;
	queueTotal: number;
	openPolls: Array<Poll>;
};

// ---------- Competition & social: leaderboards, badges, activity, Discord ----------

export const PERIODS = ["all", "year", "month"] as const;
export type Period = (typeof PERIODS)[number];
export const isPeriod = (v: unknown): v is Period => PERIODS.some((p) => p === v);

export type EarnedBadge = { key: string; earnedAt: number };
export type Streak = { current: number; longest: number };

export type WatchedRow = {
	userId: number;
	// All time: units watched (with total and % complete). Periods: dated title/season watches.
	watched: number;
	total: number | null;
	percent: number | null;
	// Periods only: dated episode watches.
	episodes: number;
};

export type HoursRow = {
	userId: number;
	minutes: number;
	// All time only.
	firstWatchMinutes: number | null;
};

export type BadgeRow = Streak & {
	userId: number;
	badges: number;
	// Newest first, up to 5.
	recent: Array<string>;
};

export type RatedItem = TierItem & { average: number; spread: number; count: number };

export type Leaderboards = {
	members: Array<Member>;
	period: Period;
	franchise: Franchise | null;
	// Each list sorted best first.
	watched: Array<WatchedRow>;
	hours: Array<HoursRow>;
	badges: Array<BadgeRow>;
	ratings: { highest: Array<RatedItem>; lowest: Array<RatedItem>; divisive: Array<RatedItem> };
	minRatings: number;
};

export const ACTIVITY_TYPES = [
	"watched",
	"rewatched",
	"rated",
	"reviewed",
	"badge",
	"joined",
	"party_scheduled",
	"party_completed",
	"poll_opened",
	"poll_closed",
] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];
export const isActivityType = (v: unknown): v is ActivityType =>
	ACTIVITY_TYPES.some((t) => t === v);

export type ActivityEvent = {
	id: number;
	type: ActivityType;
	userId: number | null;
	createdAt: number;
	item: TierItem | null;
	stars: number | null;
	watchedOn: string | null;
	badgeKey: string | null;
	pollId: number | null;
	question: string | null;
	winner: TierItem | null;
	partyId: number | null;
	scheduledAt: number | null;
	attendees: Array<number>;
};

export type ActivityPage = {
	members: Array<Member>;
	events: Array<ActivityEvent>;
	// Pass as ?before= for the next (older) page.
	nextBefore: number | null;
};

export const DISCORD_EVENTS = [...ACTIVITY_TYPES, "party_reminder"] as const;
export type DiscordEvent = (typeof DISCORD_EVENTS)[number];

export const DISCORD_WEBHOOK_PATTERN =
	/^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/;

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

export type DiscordSettings = {
	configured: boolean;
	// The webhook's id, so admins can tell which one is set without exposing its token.
	webhookId: string | null;
	events: Array<DiscordEvent>;
};
