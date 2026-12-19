// The original group-chat list, row by row. Row number = release_order.
// `seen` uses the list's member codes: L=Lucas, C=Chuck, I=Ijaz, E=Evan, T=Tyler (state as of Dec 2026).
// `query` overrides the TMDB search text when the display name won't match TMDB's.
// `phase` is filled only for MCU entries where the phase is certain; admins can fill the rest.

export type SeedKind = "movie" | "show" | "one_shot" | "special";
export type Franchise = "MCU" | "Fox" | "Sony" | "Netflix" | "Other";

export type SeedRow = {
	no: number;
	name: string;
	kind: SeedKind;
	year: number;
	franchise: Franchise;
	seen: string;
	tmdbType: "movie" | "tv";
	query?: string;
	phase?: number;
	upcoming?: boolean;
};

type Row = [
	no: number,
	name: string,
	kind: SeedKind,
	year: number,
	franchise: Franchise,
	seen: string,
	extra?: { query?: string; phase?: number; upcoming?: boolean; tmdbType?: "movie" | "tv" },
];

const ROWS: Array<Row> = [
	[1, "Blade", "movie", 1998, "Other", "L"],
	[2, "X-Men", "movie", 2000, "Fox", "LCIE"],
	[3, "Blade II", "movie", 2002, "Other", "L"],
	[4, "Spider-Man", "movie", 2002, "Sony", "LCIE"],
	[5, "Daredevil", "movie", 2003, "Fox", "LCIE"],
	[6, "X2: X-Men United", "movie", 2003, "Fox", "LCIE", { query: "X2" }],
	[7, "Spider-Man 2", "movie", 2004, "Sony", "LCIE"],
	[8, "Blade: Trinity", "movie", 2004, "Other", "L"],
	[9, "Elektra", "movie", 2005, "Fox", "L"],
	[10, "Fantastic Four", "movie", 2005, "Fox", "LCIE"],
	[11, "X-Men: The Last Stand", "movie", 2006, "Fox", "LCE"],
	[12, "Fantastic Four: Rise of the Silver Surfer", "movie", 2007, "Fox", "LCE"],
	[13, "Spider-Man 3", "movie", 2007, "Sony", "LCIE"],
	[14, "Iron Man", "movie", 2008, "MCU", "LCIE", { phase: 1 }],
	[15, "The Incredible Hulk", "movie", 2008, "MCU", "LC", { phase: 1 }],
	[16, "X-Men Origins: Wolverine", "movie", 2009, "Fox", "LCE"],
	[17, "Iron Man 2", "movie", 2010, "MCU", "LCIE", { phase: 1 }],
	[18, "Thor", "movie", 2011, "MCU", "LCIE", { phase: 1 }],
	[19, "X-Men: First Class", "movie", 2011, "Fox", "LCE"],
	[
		20,
		"One-Shot: The Consultant",
		"one_shot",
		2011,
		"MCU",
		"LCI",
		{ query: "Marvel One-Shot: The Consultant", phase: 1 },
	],
	[21, "Captain America: The First Avenger", "movie", 2011, "MCU", "LCI", { phase: 1 }],
	[
		22,
		"One-Shot: A Funny Thing Happened on the Way to Thor's Hammer",
		"one_shot",
		2011,
		"MCU",
		"LCI",
		{ query: "A Funny Thing Happened on the Way to Thor's Hammer", phase: 1 },
	],
	[23, "The Avengers", "movie", 2012, "MCU", "LCIE", { phase: 1 }],
	[24, "The Amazing Spider-Man", "movie", 2012, "Sony", "LCIE"],
	[
		25,
		"One-Shot: Item 47",
		"one_shot",
		2012,
		"MCU",
		"LCI",
		{ query: "Marvel One-Shot: Item 47", phase: 1 },
	],
	[26, "Iron Man 3", "movie", 2013, "MCU", "LCIE", { phase: 2 }],
	[
		27,
		"One-Shot: Agent Carter",
		"one_shot",
		2013,
		"MCU",
		"LCI",
		{ query: "Marvel One-Shot: Agent Carter", phase: 2 },
	],
	[28, "Thor: The Dark World", "movie", 2013, "MCU", "LCIE", { phase: 2 }],
	[29, "The Wolverine", "movie", 2013, "Fox", "LCIE"],
	[
		30,
		"One-Shot: All Hail the King",
		"one_shot",
		2014,
		"MCU",
		"LCI",
		{ query: "All Hail the King", phase: 2 },
	],
	[31, "Captain America: The Winter Soldier", "movie", 2014, "MCU", "LCIE", { phase: 2 }],
	[32, "The Amazing Spider-Man 2", "movie", 2014, "Sony", "LCIE"],
	[33, "X-Men: Days of Future Past", "movie", 2014, "Fox", "LCE"],
	[34, "Guardians of the Galaxy", "movie", 2014, "MCU", "LCIE", { phase: 2 }],
	[35, "Daredevil (Netflix)", "show", 2015, "Netflix", "LIE", { query: "Daredevil" }],
	[36, "Avengers: Age of Ultron", "movie", 2015, "MCU", "LCIE", { phase: 2 }],
	[37, "Ant-Man", "movie", 2015, "MCU", "LCIE", { phase: 2 }],
	[38, "Jessica Jones", "show", 2015, "Netflix", "LI"],
	[39, "Deadpool", "movie", 2016, "Fox", "LCIE"],
	[40, "Captain America: Civil War", "movie", 2016, "MCU", "LCIE", { phase: 3 }],
	[41, "X-Men: Apocalypse", "movie", 2016, "Fox", "LCE"],
	[42, "One-Shot: Team Thor", "one_shot", 2016, "MCU", "LCI", { query: "Team Thor" }],
	[43, "Luke Cage", "show", 2016, "Netflix", "LI"],
	[44, "Doctor Strange", "movie", 2016, "MCU", "LCIE", { phase: 3 }],
	[
		45,
		"One-Shot: Team Thor: Part 2",
		"one_shot",
		2017,
		"MCU",
		"LCI",
		{ query: "Team Thor: Part 2" },
	],
	[46, "Logan", "movie", 2017, "Fox", "LCIE"],
	[47, "Iron Fist", "show", 2017, "Netflix", "LI"],
	[48, "Guardians of the Galaxy Vol. 2", "movie", 2017, "MCU", "LCIE", { phase: 3 }],
	[49, "Spider-Man: Homecoming", "movie", 2017, "MCU", "LCIE", { phase: 3 }],
	[50, "The Defenders", "show", 2017, "Netflix", "LI"],
	[51, "Thor: Ragnarok", "movie", 2017, "MCU", "LCIE", { phase: 3 }],
	[52, "The Punisher (Netflix)", "show", 2017, "Netflix", "LCI", { query: "The Punisher" }],
	[53, "Black Panther", "movie", 2018, "MCU", "LCIE", { phase: 3 }],
	[54, "One-Shot: Team Darryl", "one_shot", 2018, "MCU", "LCI", { query: "Team Darryl" }],
	[55, "Avengers: Infinity War", "movie", 2018, "MCU", "LCIET", { phase: 3 }],
	[56, "Deadpool 2", "movie", 2018, "Fox", "LCIE"],
	[57, "Ant-Man and the Wasp", "movie", 2018, "MCU", "LCIE", { phase: 3 }],
	[58, "Venom", "movie", 2018, "Sony", "LCIET"],
	[59, "Spider-Man: Into the Spider-Verse", "movie", 2018, "Sony", "LCIE"],
	[60, "Captain Marvel", "movie", 2019, "MCU", "LCIE", { phase: 3 }],
	[61, "Avengers: Endgame", "movie", 2019, "MCU", "LCIET", { phase: 3 }],
	[62, "X-Men: Dark Phoenix", "movie", 2019, "Fox", "LCE", { query: "Dark Phoenix" }],
	[63, "Spider-Man: Far From Home", "movie", 2019, "MCU", "LCIE", { phase: 3 }],
	[64, "The New Mutants", "movie", 2020, "Fox", ""],
	[65, "WandaVision", "show", 2021, "MCU", "LCIE", { phase: 4 }],
	[66, "The Falcon and the Winter Soldier", "show", 2021, "MCU", "LCIE", { phase: 4 }],
	[67, "Loki", "show", 2021, "MCU", "LCIE", { phase: 4 }],
	[68, "Black Widow", "movie", 2021, "MCU", "LCIE", { phase: 4 }],
	[69, "What If...?", "show", 2021, "MCU", "LCIE", { phase: 4 }],
	[70, "Shang-Chi and the Legend of the Ten Rings", "movie", 2021, "MCU", "LCIE", { phase: 4 }],
	[71, "Venom: Let There Be Carnage", "movie", 2021, "Sony", "LCIT"],
	[72, "Eternals", "movie", 2021, "MCU", "", { phase: 4 }],
	[73, "Hawkeye", "show", 2021, "MCU", "LCE", { phase: 4 }],
	[74, "Spider-Man: No Way Home", "movie", 2021, "MCU", "LCIE", { phase: 4 }],
	[75, "Moon Knight", "show", 2022, "MCU", "LCIET", { phase: 4 }],
	[76, "Doctor Strange in the Multiverse of Madness", "movie", 2022, "MCU", "LCIE", { phase: 4 }],
	[77, "Ms. Marvel", "show", 2022, "MCU", "L", { phase: 4 }],
	[78, "Thor: Love and Thunder", "movie", 2022, "MCU", "LCIE", { phase: 4 }],
	[79, "I Am Groot", "show", 2022, "MCU", "LCI", { phase: 4 }],
	[80, "She-Hulk: Attorney at Law", "show", 2022, "MCU", "", { phase: 4 }],
	[81, "Werewolf by Night", "special", 2022, "MCU", "", { phase: 4 }],
	[82, "Black Panther: Wakanda Forever", "movie", 2022, "MCU", "LI", { phase: 4 }],
	[83, "The Guardians of the Galaxy Holiday Special", "special", 2022, "MCU", "LIE", { phase: 4 }],
	[84, "Ant-Man and the Wasp: Quantumania", "movie", 2023, "MCU", "LCI", { phase: 5 }],
	[85, "Guardians of the Galaxy Vol. 3", "movie", 2023, "MCU", "IE", { phase: 5 }],
	[86, "Spider-Man: Across the Spider-Verse", "movie", 2023, "Sony", "LCIE"],
	[87, "Secret Invasion", "show", 2023, "MCU", "", { phase: 5 }],
	[88, "The Marvels", "movie", 2023, "MCU", "", { phase: 5 }],
	[89, "Echo", "show", 2024, "MCU", "", { phase: 5 }],
	[90, "Deadpool & Wolverine", "movie", 2024, "MCU", "LCIET", { phase: 5 }],
	[91, "Agatha All Along", "show", 2024, "MCU", "LI", { phase: 5 }],
	[92, "Venom: The Last Dance", "movie", 2024, "Sony", "LCIET"],
	[93, "Captain America: Brave New World", "movie", 2025, "MCU", "C", { phase: 5 }],
	[94, "Daredevil: Born Again", "show", 2025, "MCU", "", { phase: 5 }],
	[95, "Thunderbolts*", "movie", 2025, "MCU", "LCIT", { phase: 5 }],
	[96, "Ironheart", "show", 2025, "MCU", "LI", { phase: 5 }],
	[97, "The Fantastic Four: First Steps", "movie", 2025, "MCU", "LCIET", { phase: 6 }],
	[98, "Eyes of Wakanda", "show", 2025, "MCU", ""],
	[99, "Marvel Zombies", "show", 2025, "MCU", "LI"],
	[100, "Wonder Man", "show", 2026, "MCU", "L"],
	[101, "The Punisher: One Last Kill", "special", 2026, "MCU", "LCI"],
	[102, "Spider-Man: Brand New Day", "movie", 2026, "MCU", "LCIT", { phase: 6 }],
	[103, "VisionQuest", "show", 2026, "MCU", "LCI"],
	[104, "Avengers: Doomsday", "movie", 2026, "MCU", "LCI", { phase: 6 }],
	[105, "Avengers: Secret Wars", "movie", 2027, "MCU", "", { phase: 6, upcoming: true }],
];

export const SEED_LIST: Array<SeedRow> = ROWS.map(
	([no, name, kind, year, franchise, seen, extra]) => ({
		no,
		name,
		kind,
		year,
		franchise,
		seen,
		// Shows are TV on TMDB; movies, One-Shots and specials are listed as movies.
		tmdbType: extra?.tmdbType ?? (kind === "show" ? "tv" : "movie"),
		query: extra?.query,
		phase: extra?.phase,
		upcoming: extra?.upcoming,
	}),
);

export function sagaForPhase(phase: number | null | undefined): string | null {
	if (!phase) {
		return null;
	}
	return phase <= 3 ? "Infinity Saga" : "Multiverse Saga";
}
