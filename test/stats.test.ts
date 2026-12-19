import { describe, expect, it } from "vite-plus/test";
import type {
	EpisodeProgress,
	StatSeason,
	StatTitle,
	UserLogs,
} from "../src/worker/watch/stats.ts";
import {
	computeStats,
	emptyLogs,
	isSeasonReleased,
	listUnits,
	seasonEpisodesSeen,
	seasonWatchCount,
} from "../src/worker/watch/stats.ts";

const TODAY = "2026-12-19";

const season = (over: Partial<StatSeason> = {}): StatSeason => ({
	id: 10,
	titleId: 2,
	releaseDate: "2015-04-10",
	episodes: 3,
	minutes: 150,
	...over,
});

const progress = (over: Partial<EpisodeProgress>): EpisodeProgress => ({
	episodes: 0,
	minLogs: 0,
	logMinutes: 0,
	distinctMinutes: 0,
	...over,
});

function logs(
	over: Partial<{
		titles: Array<[number, number]>;
		seasons: Array<[number, number]>;
		episodes: Array<[number, EpisodeProgress]>;
	}>,
): UserLogs {
	return {
		titles: new Map(over.titles ?? []),
		seasons: new Map(over.seasons ?? []),
		episodes: new Map(over.episodes ?? []),
	};
}

describe("season rollup", () => {
	it("counts a season-level log as watched", () => {
		const s = season();
		expect(seasonWatchCount(s, logs({ seasons: [[10, 1]] }))).toBe(1);
		expect(seasonEpisodesSeen(s, logs({ seasons: [[10, 1]] }))).toBe(3);
	});

	it("marks a season watched once every episode is logged", () => {
		const s = season();
		expect(
			seasonWatchCount(s, logs({ episodes: [[10, progress({ episodes: 2, minLogs: 1 })]] })),
		).toBe(0);
		expect(
			seasonEpisodesSeen(s, logs({ episodes: [[10, progress({ episodes: 2, minLogs: 1 })]] })),
		).toBe(2);
		expect(
			seasonWatchCount(s, logs({ episodes: [[10, progress({ episodes: 3, minLogs: 1 })]] })),
		).toBe(1);
	});

	it("counts complete passes through the episodes as rewatches", () => {
		const s = season();
		// One episode watched twice, the rest once: still one full pass.
		expect(
			seasonWatchCount(s, logs({ episodes: [[10, progress({ episodes: 3, minLogs: 1 })]] })),
		).toBe(1);
		expect(
			seasonWatchCount(s, logs({ episodes: [[10, progress({ episodes: 3, minLogs: 2 })]] })),
		).toBe(2);
	});

	it("adds season-level logs and episode passes together", () => {
		const s = season();
		const l = logs({ seasons: [[10, 1]], episodes: [[10, progress({ episodes: 3, minLogs: 1 })]] });
		expect(seasonWatchCount(s, l)).toBe(2);
	});

	it("can't roll up a season whose episode list is unknown", () => {
		const s = season({ episodes: 0, minutes: 0 });
		expect(seasonWatchCount(s, emptyLogs())).toBe(0);
		expect(seasonWatchCount(s, logs({ seasons: [[10, 1]] }))).toBe(1);
	});
});

describe("release rules", () => {
	it("treats seasons of upcoming titles and future seasons as unreleased", () => {
		expect(isSeasonReleased({ releaseDate: null }, { status: "released" }, TODAY)).toBe(true);
		expect(isSeasonReleased({ releaseDate: "2027-03-01" }, { status: "released" }, TODAY)).toBe(
			false,
		);
		expect(isSeasonReleased({ releaseDate: TODAY }, { status: "released" }, TODAY)).toBe(true);
		expect(isSeasonReleased({ releaseDate: null }, { status: "upcoming" }, TODAY)).toBe(false);
	});
});

describe("stats", () => {
	const titles: Array<StatTitle> = [
		{ id: 1, kind: "movie", franchise: "MCU", status: "released", tracked: true, runtimeMin: 120 },
		{
			id: 2,
			kind: "show",
			franchise: "Netflix",
			status: "released",
			tracked: true,
			runtimeMin: null,
		},
		{ id: 3, kind: "movie", franchise: "MCU", status: "upcoming", tracked: true, runtimeMin: 150 },
		{
			id: 4,
			kind: "one_shot",
			franchise: "MCU",
			status: "released",
			tracked: false,
			runtimeMin: 10,
		},
		{ id: 5, kind: "movie", franchise: "Fox", status: "released", tracked: true, runtimeMin: 100 },
	];
	const seasons: Array<StatSeason> = [
		season({ id: 10, titleId: 2 }),
		season({ id: 11, titleId: 2, releaseDate: "2027-06-01", episodes: 0, minutes: 0 }),
	];
	const units = listUnits(titles, seasons, TODAY);
	const titleMap = new Map(titles.map((t) => [t.id, t]));
	const seasonMap = new Map(seasons.map((s) => [s.id, s]));

	it("lists movies as titles and shows as seasons", () => {
		expect(units.map((u) => `${u.type}:${u.id}:${u.countable}`)).toEqual([
			"title:1:true",
			"title:3:false", // upcoming
			"title:4:false", // not tracked
			"title:5:true",
			"season:10:true",
			"season:11:false", // future season
		]);
	});

	it("computes % complete over released, tracked units", () => {
		const l = logs({ titles: [[1, 1]], seasons: [[10, 1]] });
		const s = computeStats(units, titleMap, seasonMap, l);
		expect(s.watched).toBe(2);
		expect(s.total).toBe(3);
		expect(s.percent).toBe(66.7);
	});

	it("counts rewatches in hours and first watches separately", () => {
		const l = logs({
			titles: [
				[1, 2],
				[4, 1],
			],
			seasons: [[10, 1]],
		});
		const s = computeStats(units, titleMap, seasonMap, l);
		// Movie 1 twice (240) + untracked One-Shot (10) + season (150).
		expect(s.minutes).toBe(400);
		expect(s.firstWatchMinutes).toBe(280);
	});

	it("uses episode runtimes for episode logs", () => {
		const l = logs({
			episodes: [
				[10, progress({ episodes: 2, minLogs: 1, logMinutes: 150, distinctMinutes: 100 })],
			],
		});
		const s = computeStats(units, titleMap, seasonMap, l);
		expect(s.minutes).toBe(150);
		expect(s.firstWatchMinutes).toBe(100);
		expect(s.watched).toBe(0);
	});

	it("filters by franchise", () => {
		const l = logs({
			titles: [
				[1, 1],
				[5, 1],
			],
		});
		expect(computeStats(units, titleMap, seasonMap, l, "MCU")).toMatchObject({
			watched: 1,
			total: 1,
			percent: 100,
		});
		expect(computeStats(units, titleMap, seasonMap, l, "Netflix")).toMatchObject({
			watched: 0,
			total: 1,
			percent: 0,
		});
	});

	it("reports 0% with nothing to watch", () => {
		expect(computeStats([], titleMap, seasonMap, emptyLogs()).percent).toBe(0);
	});
});
