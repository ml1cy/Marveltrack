// Response types and shared constants for the Worker and the SPA. Request schemas live
// in schemas.ts (zod stays out of the SPA bundle).
import type { PrankDelivery } from "./pranks.ts";
import type { QuizActivity } from "./quiz.ts";
import type { OpinionTarget, WatchTarget } from "./schemas.ts";

export type { OpinionTarget, WatchTarget };

export type Role = "admin" | "member";

export type Me = {
	id: number;
	username: string | null;
	displayName: string;
	emoji: string;
	avatarUrl: string | null;
	role: Role;
	// Only on the site owner (the person who set the site up): the prank screen is theirs alone.
	owner?: true;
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
	// Invites to a placeholder profile: watches already on it from the original list.
	carriedOver: number;
	// The friend group the link joins (invites only).
	group: { id: number; name: string; emoji: string } | null;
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

/** How a watch was logged. Imports and catch-ups are history: they belong to no year. */
export type WatchSource = "import" | "manual" | "party" | "catch_up";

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
	source: WatchSource;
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
	// US streaming info; null until the title has been synced from TMDB.
	providers: Providers | null;
	providersFetchedAt: number | null;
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
	source: WatchSource;
	createdAt: number;
};

export type Profile = {
	member: Member;
	// How the viewer and this member are connected, for the friend button.
	relation: FriendRelation;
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

export const REVIEW_MAX = 4000;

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
	// Timeline position (the title's, falling back to release order; seasons share their show's).
	chronoOrder: number;
	// Release year of the movie or season, when known.
	year: number | null;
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

// group is null when only one person's list was asked for (GET /api/lists?user=).
export type Lists = { members: Array<Member>; group: ListView | null; personal: Array<ListView> };

/** Whether a target is on the group queue / the viewer's own list (title page buttons). */
export type Listed = { group: number | null; mine: number | null };

export const POLL_OPTIONS_MAX = 10;
export const POLL_MAX_DAYS = 30;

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
	// Released things the viewer hasn't logged (the client picks release or timeline order).
	unseen: Array<CatalogItem>;
	// The next upcoming title, if any.
	upcoming: (CatalogItem & { releaseDate: string | null }) | null;
	onboarding: Onboarding;
};

// ---------- Onboarding ----------

export const ONBOARDING_STEPS = ["catch_up", "rate", "tiers", "list", "quiz"] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

export type Onboarding = {
	// The member hid the "Get started" checklist.
	hidden: boolean;
	done: Record<OnboardingStep, boolean>;
	// How many things they've rated (the "rate" step wants RATE_GOAL).
	rated: number;
};

export const RATE_GOAL = 3;
export const CATCH_UP_MAX = 300;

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

export type QuizRow = {
	userId: number;
	games: number;
	wins: number;
	// Percent of games won, one decimal; null before any game.
	winRate: number | null;
	points: number;
	best: number;
	// Percent of questions answered right; null before any game.
	accuracy: number | null;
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
	// Live quiz results (time-filtered by when games finished).
	quiz: Array<QuizRow>;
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
	// An upcoming title reached its release date (no actor).
	"released",
	// A live quiz game ended (credited to the top scorer; the payload has everyone).
	"quiz_finished",
	// Logged several things at once from the catch-up screen (one post instead of one per item).
	"caught_up",
] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];
export const isActivityType = (v: unknown): v is ActivityType =>
	ACTIVITY_TYPES.some((t) => t === v);

export type ActivityEvent = {
	id: number;
	type: ActivityType;
	userId: number | null;
	// Null for personal events (watches, ratings, badges…) and releases.
	groupId: number | null;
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
	quiz: QuizActivity | null;
	// caught_up: how many were logged, and a few of them.
	count: number | null;
	items: Array<TierItem>;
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

export type DiscordSettings = {
	configured: boolean;
	// The webhook's id, so admins can tell which one is set without exposing its token.
	webhookId: string | null;
	events: Array<DiscordEvent>;
};

// ---------- Catalog data (Phase 6) ----------

export type Provider = { id: number; name: string; logoPath: string | null };

/** US watch providers for a title, from TMDB (data by JustWatch). */
export type Providers = {
	// TMDB's watch page for the title, which links on to each service.
	link: string | null;
	stream: Array<Provider>;
	free: Array<Provider>;
	rent: Array<Provider>;
	buy: Array<Provider>;
};

export type TmdbType = "movie" | "tv";

export type AdminCatalogTitle = {
	id: number;
	slug: string;
	name: string;
	kind: Kind;
	franchise: Franchise;
	releaseDate: string | null;
	status: "released" | "upcoming";
	releaseOrder: number;
	chronoOrder: number | null;
	posterPath: string | null;
	tmdbId: number | null;
	tmdbType: TmdbType | null;
	syncedAt: number | null;
	syncError: string | null;
	seasons: number;
	episodes: number;
	// Unlinked titles the auto-matcher looked at: its candidates and why it didn't link one.
	match: { candidates: Array<ImportCandidate>; note: string | null } | null;
};

export type AdminCatalog = { titles: Array<AdminCatalogTitle>; tmdbConfigured: boolean };

export type SyncBatchResult = { processed: number; remaining: number; failed: number };

// ---------- Year in review ----------

/** A rankable thing with a number attached (times logged, stars, crew members who've seen it). */
export type CountedItem = TierItem & { count: number };

export type ReviewQuiz = {
	games: number;
	wins: number;
	points: number;
	best: number;
	correct: number;
	asked: number;
};

/**
 * One member's year. "This year" counts a watch when its date falls in the year, or, for an
 * undated watch someone logged by hand, when it was logged in the year. Imported history never
 * counts toward a year. Years are UTC calendar years.
 */
export type YearReview = {
	year: number;
	// The year isn't over yet (UTC).
	inProgress: boolean;
	member: Member;
	members: Array<Member>;
	years: Array<number>;
	// Movies, One-Shots, specials and seasons logged this year (rewatches included).
	logged: number;
	firstTimes: number;
	rewatches: number;
	episodes: number;
	minutes: number;
	// How many of this year's watches carry a date.
	dated: number;
	// 1-12, by date watched (or date logged when there's no date).
	busiestMonth: { month: number; count: number } | null;
	franchises: Array<{ franchise: Franchise; count: number }>;
	// Logged twice or more this year.
	mostRewatched: CountedItem | null;
	// Stars are 1-10 (half stars), as stored.
	ratings: {
		count: number;
		reviews: number;
		average: number | null;
		top: Array<CountedItem>;
		lowest: CountedItem | null;
	};
	badges: Array<{ key: string; earnedAt: number }>;
	quiz: ReviewQuiz | null;
	parties: { hosted: number; attended: number };
	// Where things stand now.
	totals: Stats;
	place: number;
	sTier: Array<TierItem>;
	twin: { userId: number; shared: number; similarity: number; agreement: number | null } | null;
	// Things nobody else in the crew has seen; count = 1.
	onlyYou: Array<CountedItem>;
	// Things most of the crew has seen and this member hasn't; count = how many have.
	missing: Array<CountedItem>;
	// The rating furthest from everyone else's (count = this member's stars, crew = their average).
	hotTake: (CountedItem & { crew: number; raters: number }) | null;
};

export type Superlative = {
	key: string;
	label: string;
	// Everyone tied for it.
	userIds: Array<number>;
	value: string;
};

export type CrewYearReview = {
	year: number;
	inProgress: boolean;
	members: Array<Member>;
	years: Array<number>;
	logged: number;
	minutes: number;
	ratings: number;
	reviews: number;
	quizGames: number;
	parties: number;
	badges: number;
	// Logged by the most members this year (count = members).
	mostWatched: Array<CountedItem>;
	superlatives: Array<Superlative>;
	people: Array<{ userId: number; logged: number; minutes: number; percent: number }>;
};

// ---------- What should we watch? ----------

export const PICK_MODES = ["fresh", "rewatch"] as const;
// fresh: at least one of them hasn't seen it. rewatch: all of them have.
export type PickMode = (typeof PICK_MODES)[number];
export const PICK_KINDS = ["movies", "seasons", "any"] as const;
// movies: movies, One-Shots and specials. seasons: seasons of shows.
export type PickKind = (typeof PICK_KINDS)[number];

export type PickResult = {
	item: CatalogItem;
	// Runtime, or a season's total; null when unknown.
	minutes: number | null;
	score: number;
	// Of the people watching.
	seenBy: Array<number>;
	unseenBy: Array<number>;
	// Everyone's ratings (stars 1-10), and just the people watching.
	rating: { average: number; count: number } | null;
	theirRating: { average: number; count: number } | null;
	topRater: { userId: number; stars: number } | null;
	onQueue: boolean;
	// People watching who have it on their own list.
	listedBy: Array<number>;
	// A later season that everyone who hasn't seen it can follow.
	nextSeason: boolean;
	// People watching who haven't seen the season before this one.
	needsEarlier: Array<number>;
};

export type PickPage = {
	members: Array<Member>;
	present: Array<number>;
	results: Array<PickResult>;
};

// ---------- Chat ----------

export const CHAT_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🔥"] as const;
export type ChatReaction = (typeof CHAT_REACTIONS)[number];
export const CHAT_MESSAGE_MAX = 1000;
export const CHAT_PAGE = 50;

// crew: everyone. item: the discussion on a movie, One-Shot, special or season. dm: two members.
export type ChatKind = "crew" | "item" | "dm";

export type ChatMessage = {
	id: number;
	// The canonical thread key ('crew', 'title:12', 'season:5', 'dm:3:7').
	thread: string;
	userId: number;
	// Empty once deleted.
	body: string;
	spoiler: boolean;
	item: TierItem | null;
	createdAt: number;
	editedAt: number | null;
	deleted: boolean;
	reactions: Array<{ emoji: string; userIds: Array<number> }>;
};

export type ChatThreadView = {
	thread: string;
	// What the page asks for: 'crew', 'title:12', 'season:5' or 'dm:<other member id>'.
	ref: string;
	kind: ChatKind;
	item: TierItem | null;
	other: Member | null;
	// Item threads: whether the viewer has seen it (messages blur until then). Always true otherwise.
	viewerWatched: boolean;
	members: Array<Member>;
	// Oldest first.
	messages: Array<ChatMessage>;
	hasMore: boolean;
	lastReadId: number;
	// Item threads count toward unread once followed (by posting, or with Follow).
	following: boolean;
};

export type ChatThreadSummary = {
	thread: string;
	ref: string;
	kind: ChatKind;
	item: TierItem | null;
	other: Member | null;
	// Null: hidden (a spoiler, or an item thread the viewer hasn't watched).
	last: { userId: number; preview: string | null; createdAt: number } | null;
	unread: number;
	following: boolean;
};

export type ChatInbox = {
	// Everyone the viewer can see (their groups and friends): names, and who they can message.
	members: Array<Member>;
	// The active group's room; null when the viewer is in no group.
	crew: ChatThreadSummary | null;
	dms: Array<ChatThreadSummary>;
	// The active group's discussions with messages, most recent first.
	threads: Array<ChatThreadSummary>;
	// Everything unread: DMs plus every group's room and followed discussions.
	unread: number;
	// Unread per group, for the group switcher.
	groups: Array<{ id: number; unread: number }>;
};

// Sent over /api/chat/ws.
export type ChatEvent =
	| { type: "message"; message: ChatMessage }
	| { type: "update"; message: ChatMessage }
	| { type: "read"; thread: string; lastReadId: number }
	// A pop-up while the app is open: the same message a push would carry.
	| { type: "notice"; notice: PushMessage }
	// From the site owner's prank screen (shared/pranks.ts).
	| { type: "prank"; prank: PrankDelivery }
	// Someone in your circle came or went. `at` is null when they've hidden their status, and
	// `announce` asks for an "is online" pop-up (they just opened the app; you want those).
	| PresenceEvent;

export type PresenceEvent = {
	type: "presence";
	id: number;
	online: boolean;
	at: number | null;
	announce?: boolean;
};

// ---------- Friend groups & friends ----------

export type GroupRole = "admin" | "member";

/** One of the viewer's groups, as the header switcher lists them. */
export type MyGroup = { id: number; name: string; emoji: string; role: GroupRole };

/** GET /api/me: who's signed in, their groups and which one this request was about. */
export type MeResponse = { user: Me; groups: Array<MyGroup>; group: number | null };

export const GROUP_NAME_MAX = 40;
// Groups one member can be in, and people one group can hold (keeps pages and quizzes sane).
export const GROUP_LIMIT = 10;
export const GROUP_SIZE_MAX = 30;

/** A member of a group, with their place in it. */
export type GroupMember = Member & { groupRole: GroupRole; joinedAt: number };

export type GroupInviteLink = {
	id: number;
	displayName: string | null;
	emoji: string | null;
	expiresAt: number;
};

/** GET /api/groups/:id */
export type GroupDetail = {
	group: { id: number; name: string; emoji: string; createdAt: number };
	// The viewer's role; site admins who aren't members see the page as "admin" too.
	role: GroupRole;
	member: boolean;
	members: Array<GroupMember>;
	// Admins only (empty for everyone else).
	invites: Array<GroupInviteLink>;
	pending: Array<Member>;
	// Admins only: friends who could be added.
	friendsToAdd: Array<Member>;
};

/** A group asked the viewer to join. */
export type GroupRequest = {
	group: { id: number; name: string; emoji: string; members: number };
	invitedBy: Member | null;
	createdAt: number;
};

/** GET /api/groups */
export type GroupsPage = {
	groups: Array<MyGroup & { members: number }>;
	requests: Array<GroupRequest>;
};

export type FriendRelation = "self" | "friend" | "incoming" | "outgoing" | "none";

export type Friend = Member & { since: number };

/** GET /api/friends */
export type FriendsPage = {
	friends: Array<Friend>;
	// Asked to be your friend / you asked them.
	incoming: Array<Friend>;
	outgoing: Array<Friend>;
};

/** GET /api/friends/find: someone found by exact username, with only what a stranger may see. */
export type FoundPerson = {
	person: { id: number; username: string; displayName: string; emoji: string } | null;
	relation: FriendRelation;
};

// ---------- Online status ----------

export type PresenceEntry = {
	id: number;
	username: string;
	displayName: string;
	emoji: string;
	online: boolean;
	lastSeenAt: number | null;
};

/** GET /api/presence: your circle's status. Hiding your own hides everyone else's from you. */
export type PresenceSnapshot = { hidden: boolean; people: Array<PresenceEntry> };

// ---------- Push notifications ----------

/** What a member can be notified about; each can be turned off. */
export const PUSH_KINDS = [
	"dms",
	"threads",
	"crew",
	"parties",
	"polls",
	"quiz",
	"releases",
	"friends",
] as const;
export type PushKind = (typeof PUSH_KINDS)[number];

/** Everything above pops up in the app too; these only pop up in the app, never as a push. */
export const TOAST_ONLY_KINDS = ["online", "badges"] as const;
export const NOTICE_KINDS = [...PUSH_KINDS, ...TOAST_ONLY_KINDS] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];
export const isPushKind = (kind: string): kind is PushKind =>
	(PUSH_KINDS as ReadonlyArray<string>).includes(kind);
export type PushPrefs = Record<NoticeKind, boolean>;

// The group room can be busy, so it starts off; everything else starts on.
export const PUSH_DEFAULTS: PushPrefs = {
	dms: true,
	threads: true,
	crew: false,
	parties: true,
	polls: true,
	quiz: true,
	releases: true,
	friends: true,
	online: true,
	badges: true,
};

export type PushDevice = {
	id: number;
	label: string | null;
	// Lets the page tell which row is the device it's running on.
	endpoint: string;
	createdAt: number;
	lastOkAt: number | null;
};

/** GET /api/push */
export type PushSettings = {
	// False until the VAPID_KEY secret is set.
	enabled: boolean;
	publicKey: string | null;
	prefs: PushPrefs;
	devices: Array<PushDevice>;
};

/** What the service worker receives. `{when}` in the body is replaced with `when`, in local time. */
export type PushMessage = {
	kind: NoticeKind | "test";
	title: string;
	body: string;
	url: string;
	tag?: string;
	when?: number;
};
