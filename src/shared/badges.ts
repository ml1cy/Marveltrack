// Badge definitions, shared by the Worker (awarding) and the SPA (showing locked badges).
// Badge art is emoji. Collection badges name rows of the original group-chat list
// (src/worker/import/seed-list.ts); a show row means that show's first season.

export type BadgeDef = {
	key: string;
	name: string;
	description: string;
	icon: string;
};

export const BADGES: ReadonlyArray<BadgeDef> = [
	{
		key: "infinity_saga",
		name: "Infinity Saga Complete",
		description: "Every MCU movie from Iron Man to Spider-Man: Far From Home",
		icon: "💎",
	},
	{
		key: "fox_xmen",
		name: "Fox X-Men Completionist",
		description: "Every Fox X-Men movie, from X-Men to The New Mutants",
		icon: "🧬",
	},
	{
		key: "defenders",
		name: "Defenders Assemble",
		description: "Every Netflix Defenders show on the list",
		icon: "🥋",
	},
	{
		key: "spider_verse",
		name: "Spider-Verse",
		description: "Both Spider-Verse movies",
		icon: "🕷️",
	},
	{
		key: "venom_trilogy",
		name: "Venom Trilogy",
		description: "All three Venom movies",
		icon: "🖤",
	},
	{
		key: "blade_runner",
		name: "Blade Runner",
		description: "Blade, Blade II and Blade: Trinity",
		icon: "🗡️",
	},
	{
		key: "one_shot_collector",
		name: "One-Shot Collector",
		description: "Every Marvel One-Shot",
		icon: "🎞️",
	},
	{
		key: "perfectly_balanced",
		name: "Perfectly Balanced",
		description: "Watched half of everything released",
		icon: "🫰",
	},
	{
		key: "whatever_it_takes",
		name: "Whatever It Takes",
		description: "Watched everything released",
		icon: "🏆",
	},
	{
		key: "day_one",
		name: "Day One",
		description: "Logged a watch on its release date",
		icon: "📅",
	},
	{
		key: "party_animal",
		name: "Party Animal",
		description: "Attended 5 watch parties",
		icon: "🎉",
	},
	{ key: "critic", name: "Critic", description: "Wrote 25 reviews", icon: "✍️" },
	{
		key: "streak_4",
		name: "On a Roll",
		description: "A dated watch every week for 4 weeks in a row",
		icon: "🔥",
	},
	{
		key: "streak_12",
		name: "Binge Mode",
		description: "A dated watch every week for 12 weeks in a row",
		icon: "⚡",
	},
	{
		key: "streak_52",
		name: "Endgame Stamina",
		description: "A dated watch every week for a whole year",
		icon: "☄️",
	},
	{ key: "quiz_win", name: "Worthy", description: "Won a live quiz", icon: "🔨" },
	{ key: "quiz_master", name: "Quizmaster", description: "Won 10 live quizzes", icon: "🧠" },
	{
		key: "quiz_perfect",
		name: "Perfect Recall",
		description: "Got every question right in a quiz of 5 or more",
		icon: "🎯",
	},
];

export const badgeByKey = (key: string) => BADGES.find((b) => b.key === key);
