import { Link } from "react-router";
import type { Member } from "../../shared/api.ts";

// Read once per page load: the season doesn't change while the app is open.
const LOADED = new Date();

/** The year a review is about: last year during January, this year otherwise. */
export const reviewYear = (now = LOADED) =>
	now.getUTCMonth() === 0 ? now.getUTCFullYear() - 1 : now.getUTCFullYear();

/** Review season: December and January, when Home invites everyone to theirs. */
export const isReviewSeason = (now = LOADED) => now.getUTCMonth() === 11 || now.getUTCMonth() === 0;

/** A red comic-panel strip linking to a member's year in review. */
export function ReviewBanner({
	member,
	isMe,
}: {
	member: Pick<Member, "id" | "username" | "displayName" | "emoji">;
	isMe: boolean;
}) {
	const year = reviewYear();
	return (
		<Link
			to={`/review/${year}/${member.username ?? member.id}`}
			className="relative isolate flex items-center gap-4 overflow-hidden rounded-2xl bg-hero p-4 text-white shadow-[5px_5px_0_#000] hover:brightness-110"
		>
			<span
				aria-hidden
				className="absolute inset-0 -z-10"
				style={{
					backgroundImage: "radial-gradient(rgba(0,0,0,0.16) 2px, transparent 2.5px)",
					backgroundSize: "14px 14px",
				}}
			/>
			<span aria-hidden className="text-5xl drop-shadow-[3px_3px_0_rgba(0,0,0,0.35)]">
				{member.emoji}
			</span>
			<span className="min-w-0 flex-1">
				<span className="block font-display text-3xl leading-none tracking-wide">
					{isMe ? "Your" : `${member.displayName}'s`} {year} in review
				</span>
				<span className="text-sm font-semibold">
					{isMe ? "What you watched, rated and won this year" : "Play their year, page by page"}
				</span>
			</span>
			<span
				aria-hidden
				className="rounded-lg bg-gold px-3 py-2 text-sm font-bold text-ink shadow-[3px_3px_0_rgba(0,0,0,0.4)]"
			>
				Play
			</span>
		</Link>
	);
}
