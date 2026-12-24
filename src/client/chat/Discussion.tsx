// The discussion box on a title page: the movie's thread, or a chosen season's for shows.
// Loaded lazily, so the title page doesn't carry the chat code until it's needed.

import { useState } from "react";
import { Link } from "react-router";
import { FollowButton, UnwatchedNote } from "../pages/Chat.tsx";
import { ChatThread } from "./Thread.tsx";

export type DiscussionSeason = { id: number; number: number; released: boolean };

export function Discussion({
	titleId,
	name,
	seasons,
}: {
	titleId: number;
	name: string;
	// Shows only; movies, One-Shots and specials have one thread.
	seasons: Array<DiscussionSeason> | null;
}) {
	const released = seasons?.filter((s) => s.released) ?? [];
	const [seasonId, setSeasonId] = useState<number | null>(released[0]?.id ?? null);
	if (seasons && seasonId === null) {
		return null;
	}
	const season = released.find((s) => s.id === seasonId);
	const ref = seasons ? `season:${seasonId}` : `title:${titleId}`;
	const label = season ? `${name} Season ${season.number}` : name;
	return (
		<section
			id="discussion"
			aria-labelledby="discussion-title"
			className="overflow-hidden rounded-2xl border border-line bg-panel"
		>
			<ChatThread
				key={ref}
				chatRef={ref}
				placeholder="Say what you thought"
				className="h-[30rem]"
				empty={`Nobody's talked about ${label} yet. Say what you thought.`}
				header={(view, setFollowing) => (
					<div className="border-b border-line">
						<div className="flex flex-wrap items-center gap-2 p-3">
							<h2 id="discussion-title" className="mr-auto text-base font-semibold">
								Discussion
							</h2>
							<Link to={`/chat/t/${view.ref}`} className="text-sm text-gold underline">
								Full screen
							</Link>
							<FollowButton following={view.following} onChange={setFollowing} />
						</div>
						{released.length > 1 && (
							<div
								role="group"
								aria-label="Season"
								className="flex gap-1 overflow-x-auto px-3 pb-3"
							>
								{released.map((s) => (
									<button
										key={s.id}
										type="button"
										aria-pressed={s.id === seasonId}
										onClick={() => setSeasonId(s.id)}
										className={`shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium ${s.id === seasonId ? "bg-panel-2 text-white" : "text-muted hover:text-white"}`}
									>
										Season {s.number}
									</button>
								))}
							</div>
						)}
						{!view.viewerWatched && <UnwatchedNote name={label} />}
					</div>
				)}
			/>
		</section>
	);
}
