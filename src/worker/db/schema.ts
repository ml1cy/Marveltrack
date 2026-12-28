import { sql } from "drizzle-orm";
import {
	index,
	integer,
	primaryKey,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";

// Conventions: timestamps are integer milliseconds since epoch (UTC).
// Calendar dates (release dates, watch dates) are 'YYYY-MM-DD' text.

const now = sql`(unixepoch('subsec') * 1000)`;
const createdAt = () => integer("created_at", { mode: "timestamp_ms" }).notNull().default(now);

export const TARGET_TYPES = ["title", "season", "episode"] as const;
export type TargetType = (typeof TARGET_TYPES)[number];

// ---------- People & auth ----------

export const users = sqliteTable("users", {
	id: integer("id").primaryKey({ autoIncrement: true }),
	// Null for placeholder profiles that nobody has claimed yet. Stored lowercase.
	username: text("username").unique(),
	// PBKDF2 hash string (see src/worker/lib/password.ts); null until claimed.
	passwordHash: text("password_hash"),
	displayName: text("display_name").notNull(),
	emoji: text("emoji").notNull(),
	avatarUrl: text("avatar_url"),
	role: text("role", { enum: ["admin", "member"] })
		.notNull()
		.default("member"),
	// Single-letter code used by the original group-chat list (L, C, I, E, T).
	importCode: text("import_code").unique(),
	claimedAt: integer("claimed_at", { mode: "timestamp_ms" }),
	// Onboarding: first saved catch-up, and when the "Get started" checklist was hidden.
	caughtUpAt: integer("caught_up_at", { mode: "timestamp_ms" }),
	checklistHiddenAt: integer("checklist_hidden_at", { mode: "timestamp_ms" }),
	// Which push notifications they want, JSON (see PUSH_KINDS); null = the defaults.
	pushPrefs: text("push_prefs"),
	// Online status: when they were last in the app, and whether they hide it.
	lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" }),
	presenceHidden: integer("presence_hidden", { mode: "boolean" }).notNull().default(false),
	createdAt: createdAt(),
});

// Single-use links an admin shares. "invite": pick a username and password (claiming a
// placeholder profile or creating a new one). "reset": set a new password for an existing account.
export const invites = sqliteTable(
	"invites",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		kind: text("kind", { enum: ["invite", "reset"] })
			.notNull()
			.default("invite"),
		tokenHash: text("token_hash").notNull().unique(),
		// Placeholder to claim (invite) or account to reset (reset). Null: invite creates a new profile.
		userId: integer("user_id").references(() => users.id, { onDelete: "cascade" }),
		// Used to create a new profile when the invite isn't linked to a placeholder.
		displayName: text("display_name"),
		emoji: text("emoji"),
		invitedBy: integer("invited_by").references(() => users.id, { onDelete: "set null" }),
		// The friend group a new member joins (invites only). Existing members can use it to join too.
		groupId: integer("group_id").references(() => groups.id, { onDelete: "cascade" }),
		expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
		usedAt: integer("used_at", { mode: "timestamp_ms" }),
		revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
		createdAt: createdAt(),
	},
	(t) => [index("invites_user_idx").on(t.userId)],
);

export const sessions = sqliteTable(
	"sessions",
	{
		// SHA-256 of the cookie value; the raw session id never touches the database.
		id: text("id").primaryKey(),
		userId: integer("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
		createdAt: createdAt(),
	},
	(t) => [index("sessions_user_idx").on(t.userId)],
);

// ---------- Friend groups & friends ----------

// A friend group: its own queue, polls, parties, chat, feed, leaderboards and quizzes. The
// original crew is group 1. Watches, ratings and personal tier lists belong to people, not groups.
export const groups = sqliteTable("groups", {
	id: integer("id").primaryKey({ autoIncrement: true }),
	name: text("name").notNull(),
	emoji: text("emoji").notNull().default("🍿"),
	createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
	createdAt: createdAt(),
});

export const groupMembers = sqliteTable(
	"group_members",
	{
		groupId: integer("group_id")
			.notNull()
			.references(() => groups.id, { onDelete: "cascade" }),
		userId: integer("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		// Group admins invite, add and remove people, rename the group and set its Discord webhook.
		role: text("role", { enum: ["admin", "member"] })
			.notNull()
			.default("member"),
		joinedAt: integer("joined_at", { mode: "timestamp_ms" }).notNull().default(now),
	},
	(t) => [
		primaryKey({ columns: [t.groupId, t.userId] }),
		index("group_members_user_idx").on(t.userId),
	],
);

// A group admin asked a friend to join; waits for the friend to accept or decline.
export const groupRequests = sqliteTable(
	"group_requests",
	{
		groupId: integer("group_id")
			.notNull()
			.references(() => groups.id, { onDelete: "cascade" }),
		userId: integer("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		invitedBy: integer("invited_by").references(() => users.id, { onDelete: "set null" }),
		createdAt: createdAt(),
	},
	(t) => [
		primaryKey({ columns: [t.groupId, t.userId] }),
		index("group_requests_user_idx").on(t.userId),
	],
);

// One row per pair of people, lower id first. Pending until the other person accepts.
export const friendships = sqliteTable(
	"friendships",
	{
		userLow: integer("user_low")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		userHigh: integer("user_high")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		requestedBy: integer("requested_by")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		status: text("status", { enum: ["pending", "accepted"] })
			.notNull()
			.default("pending"),
		createdAt: createdAt(),
		acceptedAt: integer("accepted_at", { mode: "timestamp_ms" }),
	},
	(t) => [
		primaryKey({ columns: [t.userLow, t.userHigh] }),
		index("friendships_high_idx").on(t.userHigh),
	],
);

// Fixed-window counters for login/setup/invite rate limiting.
export const rateLimits = sqliteTable("rate_limits", {
	key: text("key").primaryKey(),
	windowStart: integer("window_start").notNull(),
	count: integer("count").notNull(),
});

// ---------- Catalog ----------

export const titles = sqliteTable(
	"titles",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		tmdbId: integer("tmdb_id"),
		tmdbType: text("tmdb_type", { enum: ["movie", "tv"] }),
		kind: text("kind", { enum: ["movie", "show", "one_shot", "special"] }).notNull(),
		name: text("name").notNull(),
		shortName: text("short_name"),
		slug: text("slug").notNull().unique(),
		franchise: text("franchise", { enum: ["MCU", "Fox", "Sony", "Netflix", "Other"] }).notNull(),
		saga: text("saga"),
		phase: integer("phase"),
		releaseDate: text("release_date"),
		runtimeMin: integer("runtime_min"),
		posterPath: text("poster_path"),
		overview: text("overview"),
		releaseOrder: integer("release_order").notNull(),
		chronoOrder: integer("chrono_order"),
		status: text("status", { enum: ["released", "upcoming"] })
			.notNull()
			.default("released"),
		tracked: integer("tracked", { mode: "boolean" }).notNull().default(true),
		// Last TMDB refresh (null = due now) and why it failed, if it did.
		syncedAt: integer("synced_at", { mode: "timestamp_ms" }),
		syncError: text("sync_error"),
		// Top-billed cast from TMDB credits (for quiz questions): [{ name, character }].
		cast: text("cast", { mode: "json" }).$type<Array<{ name: string; character: string }>>(),
		createdAt: createdAt(),
	},
	(t) => [uniqueIndex("titles_tmdb_idx").on(t.tmdbType, t.tmdbId)],
);

export const seasons = sqliteTable(
	"seasons",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		titleId: integer("title_id")
			.notNull()
			.references(() => titles.id, { onDelete: "cascade" }),
		number: integer("number").notNull(),
		name: text("name"),
		releaseDate: text("release_date"),
		episodeCount: integer("episode_count"),
		listOrder: integer("list_order"),
		chronoOrder: integer("chrono_order"),
	},
	(t) => [uniqueIndex("seasons_title_number_idx").on(t.titleId, t.number)],
);

export const episodes = sqliteTable(
	"episodes",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		seasonId: integer("season_id")
			.notNull()
			.references(() => seasons.id, { onDelete: "cascade" }),
		number: integer("number").notNull(),
		name: text("name"),
		airDate: text("air_date"),
		runtimeMin: integer("runtime_min"),
	},
	(t) => [uniqueIndex("episodes_season_number_idx").on(t.seasonId, t.number)],
);

// ---------- Watching & opinions ----------

export const watchLogs = sqliteTable(
	"watch_logs",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		userId: integer("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		targetType: text("target_type", { enum: TARGET_TYPES }).notNull(),
		targetId: integer("target_id").notNull(),
		watchedOn: text("watched_on"),
		source: text("source", { enum: ["import", "manual", "party", "catch_up"] })
			.notNull()
			.default("manual"),
		partyId: integer("party_id"),
		createdAt: createdAt(),
	},
	(t) => [
		index("watch_logs_user_target_idx").on(t.userId, t.targetType, t.targetId),
		index("watch_logs_target_idx").on(t.targetType, t.targetId),
	],
);

export const ratings = sqliteTable(
	"ratings",
	{
		userId: integer("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		targetType: text("target_type", { enum: ["title", "season"] }).notNull(),
		targetId: integer("target_id").notNull(),
		// Half-star steps: 1 = 0.5 stars … 10 = 5 stars.
		stars: integer("stars").notNull(),
		review: text("review"),
		hasSpoilers: integer("has_spoilers", { mode: "boolean" }).notNull().default(false),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(now),
	},
	(t) => [primaryKey({ columns: [t.userId, t.targetType, t.targetId] })],
);

export const tierEntries = sqliteTable(
	"tier_entries",
	{
		userId: integer("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		targetType: text("target_type", { enum: ["title", "season"] }).notNull(),
		targetId: integer("target_id").notNull(),
		tier: text("tier", { enum: ["S", "A", "B", "C", "D", "F"] }).notNull(),
		position: integer("position").notNull(),
	},
	(t) => [primaryKey({ columns: [t.userId, t.targetType, t.targetId] })],
);

// ---------- Together ----------

export const lists = sqliteTable(
	"lists",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		kind: text("kind", { enum: ["group", "personal"] }).notNull(),
		ownerId: integer("owner_id").references(() => users.id, { onDelete: "cascade" }),
		// The friend group whose queue this is (kind 'group').
		groupId: integer("group_id").references(() => groups.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
	},
	// One personal list per member, created on first use; one queue per group.
	(t) => [
		uniqueIndex("lists_personal_owner_idx")
			.on(t.ownerId)
			.where(sql`kind = 'personal'`),
		uniqueIndex("lists_group_idx")
			.on(t.groupId)
			.where(sql`kind = 'group'`),
	],
);

export const listItems = sqliteTable(
	"list_items",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		listId: integer("list_id")
			.notNull()
			.references(() => lists.id, { onDelete: "cascade" }),
		targetType: text("target_type", { enum: ["title", "season"] }).notNull(),
		targetId: integer("target_id").notNull(),
		addedBy: integer("added_by").references(() => users.id, { onDelete: "set null" }),
		note: text("note"),
		position: integer("position").notNull(),
		createdAt: createdAt(),
	},
	(t) => [
		index("list_items_list_idx").on(t.listId, t.position),
		uniqueIndex("list_items_target_idx").on(t.listId, t.targetType, t.targetId),
	],
);

export const polls = sqliteTable("polls", {
	id: integer("id").primaryKey({ autoIncrement: true }),
	groupId: integer("group_id").references(() => groups.id, { onDelete: "cascade" }),
	createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
	question: text("question").notNull(),
	closesAt: integer("closes_at", { mode: "timestamp_ms" }),
	status: text("status", { enum: ["open", "closed"] })
		.notNull()
		.default("open"),
	winnerItem: integer("winner_item"),
	createdAt: createdAt(),
});

export const pollOptions = sqliteTable("poll_options", {
	id: integer("id").primaryKey({ autoIncrement: true }),
	pollId: integer("poll_id")
		.notNull()
		.references(() => polls.id, { onDelete: "cascade" }),
	targetType: text("target_type", { enum: ["title", "season"] }).notNull(),
	targetId: integer("target_id").notNull(),
});

export const pollVotes = sqliteTable(
	"poll_votes",
	{
		pollId: integer("poll_id")
			.notNull()
			.references(() => polls.id, { onDelete: "cascade" }),
		userId: integer("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		optionId: integer("option_id")
			.notNull()
			.references(() => pollOptions.id, { onDelete: "cascade" }),
	},
	(t) => [primaryKey({ columns: [t.pollId, t.userId] })],
);

export const parties = sqliteTable("parties", {
	id: integer("id").primaryKey({ autoIncrement: true }),
	groupId: integer("group_id").references(() => groups.id, { onDelete: "cascade" }),
	hostId: integer("host_id").references(() => users.id, { onDelete: "set null" }),
	targetType: text("target_type", { enum: TARGET_TYPES }).notNull(),
	targetId: integer("target_id").notNull(),
	scheduledAt: integer("scheduled_at", { mode: "timestamp_ms" }).notNull(),
	location: text("location"),
	notes: text("notes"),
	status: text("status", { enum: ["planned", "completed", "cancelled"] })
		.notNull()
		.default("planned"),
	// The poll this party was planned from, if any.
	pollId: integer("poll_id").references(() => polls.id, { onDelete: "set null" }),
	completedAt: integer("completed_at", { mode: "timestamp_ms" }),
	// When the Discord reminder went out (or was skipped), so it's sent once.
	remindedAt: integer("reminded_at", { mode: "timestamp_ms" }),
	createdAt: createdAt(),
});

export const partyRsvps = sqliteTable(
	"party_rsvps",
	{
		partyId: integer("party_id")
			.notNull()
			.references(() => parties.id, { onDelete: "cascade" }),
		userId: integer("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		status: text("status", { enum: ["going", "maybe", "no", "attended"] }).notNull(),
	},
	(t) => [primaryKey({ columns: [t.partyId, t.userId] })],
);

// ---------- Competition & social ----------

export const badges = sqliteTable("badges", {
	id: integer("id").primaryKey({ autoIncrement: true }),
	key: text("key").notNull().unique(),
	name: text("name").notNull(),
	description: text("description").notNull(),
	icon: text("icon").notNull(),
});

export const userBadges = sqliteTable(
	"user_badges",
	{
		userId: integer("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		badgeId: integer("badge_id")
			.notNull()
			.references(() => badges.id, { onDelete: "cascade" }),
		earnedAt: integer("earned_at", { mode: "timestamp_ms" }).notNull().default(now),
	},
	(t) => [primaryKey({ columns: [t.userId, t.badgeId] })],
);

export const activity = sqliteTable(
	"activity",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		userId: integer("user_id").references(() => users.id, { onDelete: "cascade" }),
		// Set for group events (polls, parties, quizzes, joining). Null for someone's own watches,
		// ratings and badges, which show in every group they're in and in their friends' feeds.
		groupId: integer("group_id").references(() => groups.id, { onDelete: "cascade" }),
		type: text("type").notNull(),
		targetType: text("target_type"),
		targetId: integer("target_id"),
		payload: text("payload", { mode: "json" }),
		createdAt: createdAt(),
	},
	(t) => [index("activity_created_idx").on(t.createdAt)],
);

export const settings = sqliteTable("settings", {
	key: text("key").primaryKey(),
	value: text("value").notNull(),
});

export const providerCache = sqliteTable(
	"provider_cache",
	{
		titleId: integer("title_id")
			.notNull()
			.references(() => titles.id, { onDelete: "cascade" }),
		region: text("region").notNull(),
		providers: text("providers", { mode: "json" }).notNull(),
		fetchedAt: integer("fetched_at", { mode: "timestamp_ms" }).notNull(),
	},
	(t) => [primaryKey({ columns: [t.titleId, t.region] })],
);

/** The auto-matcher's last look at an unlinked title: candidates to pick from in Admin → Catalog. */
export const tmdbMatches = sqliteTable("tmdb_matches", {
	titleId: integer("title_id")
		.primaryKey()
		.references(() => titles.id, { onDelete: "cascade" }),
	candidates: text("candidates", { mode: "json" }).$type<Array<TmdbCandidate>>().notNull(),
	note: text("note"),
	checkedAt: integer("checked_at", { mode: "timestamp_ms" }).notNull(),
});

// ---------- Live quiz ----------

export const quizGames = sqliteTable(
	"quiz_games",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		// Short join code; also names the game's Durable Object.
		code: text("code").notNull().unique(),
		groupId: integer("group_id").references(() => groups.id, { onDelete: "cascade" }),
		hostId: integer("host_id").references(() => users.id, { onDelete: "set null" }),
		mode: text("mode", { enum: ["teams", "ffa"] }).notNull(),
		rounds: integer("rounds").notNull(),
		seconds: integer("seconds").notNull(),
		sources: text("sources", { mode: "json" }).$type<Array<string>>().notNull(),
		status: text("status", { enum: ["lobby", "playing", "finished", "abandoned"] })
			.notNull()
			.default("lobby"),
		// Keys of the questions asked, so lore and admin questions don't repeat too soon.
		questionKeys: text("question_keys", { mode: "json" }).$type<Array<string>>(),
		// Finished games: team scores [team 0, team 1] (teams mode only).
		teamScores: text("team_scores", { mode: "json" }).$type<Array<number>>(),
		winningTeam: integer("winning_team"),
		createdAt: createdAt(),
		startedAt: integer("started_at", { mode: "timestamp_ms" }),
		finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
	},
	(t) => [index("quiz_games_status_idx").on(t.status, t.finishedAt)],
);

export const quizPlayers = sqliteTable(
	"quiz_players",
	{
		gameId: integer("game_id")
			.notNull()
			.references(() => quizGames.id, { onDelete: "cascade" }),
		userId: integer("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		// 0 or 1 in teams mode; null in free-for-all.
		team: integer("team"),
		score: integer("score").notNull().default(0),
		correct: integer("correct").notNull().default(0),
		// 1 = won (ties share a place); set when the game finishes.
		place: integer("place"),
		joinedAt: createdAt(),
	},
	(t) => [
		primaryKey({ columns: [t.gameId, t.userId] }),
		index("quiz_players_user_idx").on(t.userId),
	],
);

// Questions written by admins (the lore bank lives in src/worker/quiz/lore.ts).
export const quizQuestions = sqliteTable("quiz_questions", {
	id: integer("id").primaryKey({ autoIncrement: true }),
	prompt: text("prompt").notNull(),
	// The right answer first, then the wrong ones; shuffled when asked.
	choices: text("choices", { mode: "json" }).$type<Array<string>>().notNull(),
	explanation: text("explanation"),
	active: integer("active", { mode: "boolean" }).notNull().default(true),
	createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
	createdAt: createdAt(),
	updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(now),
});

// ---------- Import of the original group-chat list ----------

export const importRows = sqliteTable("import_rows", {
	// Row number in the original list; becomes release_order.
	rowNo: integer("row_no").primaryKey(),
	name: text("name").notNull(),
	kind: text("kind", { enum: ["movie", "show", "one_shot", "special"] }).notNull(),
	franchise: text("franchise", { enum: ["MCU", "Fox", "Sony", "Netflix", "Other"] }).notNull(),
	year: integer("year"),
	upcoming: integer("upcoming", { mode: "boolean" }).notNull().default(false),
	seenBy: text("seen_by").notNull().default(""),
	tmdbType: text("tmdb_type", { enum: ["movie", "tv"] }).notNull(),
	// Matcher output: chosen match plus alternatives for the review screen.
	tmdbId: integer("tmdb_id"),
	confidence: integer("confidence"),
	candidates: text("candidates", { mode: "json" }).$type<Array<TmdbCandidate>>(),
	status: text("status", {
		enum: ["pending", "matched", "needs_review", "confirmed", "no_match", "committed"],
	})
		.notNull()
		.default("pending"),
	note: text("note"),
	chronoOrder: integer("chrono_order"),
	titleId: integer("title_id").references(() => titles.id, { onDelete: "set null" }),
});

export type TmdbCandidate = {
	id: number;
	name: string;
	date: string | null;
	posterPath: string | null;
	overview: string;
	score: number;
};

// ---------- Chat ----------

// One row per message. `thread` names the conversation: 'crew:<group>' (a group's room),
// 'title:<group>:<id>' or 'season:<group>:<id>' (a group's discussion of a movie, One-Shot,
// special or season), or 'dm:<a>:<b>' (two people, lower id first).
export const chatMessages = sqliteTable(
	"chat_messages",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		thread: text("thread").notNull(),
		userId: integer("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		body: text("body").notNull(),
		// Blurred for everyone until tapped (crew room and DMs; title threads blur by watch state).
		spoiler: integer("spoiler", { mode: "boolean" }).notNull().default(false),
		// An optional movie or season card shared with the message.
		attachType: text("attach_type", { enum: ["title", "season"] }),
		attachId: integer("attach_id"),
		createdAt: createdAt(),
		editedAt: integer("edited_at", { mode: "timestamp_ms" }),
		// Deleted messages keep their row (so the thread doesn't jump) with the body cleared.
		deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
	},
	(t) => [index("chat_messages_thread_idx").on(t.thread, t.id)],
);

export const chatReactions = sqliteTable(
	"chat_reactions",
	{
		messageId: integer("message_id")
			.notNull()
			.references(() => chatMessages.id, { onDelete: "cascade" }),
		userId: integer("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		emoji: text("emoji").notNull(),
		createdAt: createdAt(),
	},
	(t) => [primaryKey({ columns: [t.messageId, t.userId, t.emoji] })],
);

// How far each member has read each thread. For title threads, a row also means "following":
// only followed title threads count toward unread.
export const chatReads = sqliteTable(
	"chat_reads",
	{
		userId: integer("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		thread: text("thread").notNull(),
		lastReadId: integer("last_read_id").notNull().default(0),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(now),
	},
	(t) => [primaryKey({ columns: [t.userId, t.thread] })],
);

// ---------- Push notifications ----------

// One row per device (browser) that turned notifications on. The endpoint is the push service's
// URL for that browser; p256dh and auth are its keys, which messages are encrypted to.
export const pushSubscriptions = sqliteTable(
	"push_subscriptions",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		userId: integer("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		endpoint: text("endpoint").notNull().unique(),
		p256dh: text("p256dh").notNull(),
		auth: text("auth").notNull(),
		// "iPhone", "Chrome on Android"…, guessed from the browser when it subscribed.
		label: text("label"),
		createdAt: createdAt(),
		lastOkAt: integer("last_ok_at", { mode: "timestamp_ms" }),
	},
	(t) => [index("push_subscriptions_user_idx").on(t.userId)],
);

// Notifications waiting to go out, one per member. Sent right after the change that made them
// (up to a budget per request) and by the cron every 15 minutes; dropped once past expires_at.
export const pushOutbox = sqliteTable("push_outbox", {
	id: integer("id").primaryKey({ autoIncrement: true }),
	userId: integer("user_id")
		.notNull()
		.references(() => users.id, { onDelete: "cascade" }),
	// JSON: the notification (title, body, url, tag) and how to send it (ttl, urgency, topic).
	payload: text("payload").notNull(),
	createdAt: createdAt(),
	expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
	// Set while a flush is sending it, so overlapping flushes don't send it twice.
	claimedAt: integer("claimed_at", { mode: "timestamp_ms" }),
});
