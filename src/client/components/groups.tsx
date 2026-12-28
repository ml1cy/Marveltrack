import { useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "react-router";
import { useAuth } from "../auth.tsx";
import { useChatLive } from "../chat/live.tsx";
import { ChevronDown } from "./icons.tsx";
import { Sheet } from "./items.tsx";
import { Card } from "./ui.tsx";

/** Unread chat messages in each of your groups (from the shared inbox). */
function useGroupUnread(): Map<number, number> {
	const { inbox } = useChatLive();
	return new Map((inbox?.groups ?? []).map((g) => [g.id, g.unread]));
}

/**
 * The header's group picker: the active group's emoji (and name on wider screens). Opens a sheet
 * listing your groups with their unread counts, plus links to manage groups and friends.
 */
export function GroupSwitcher({
	compact = false,
	wide = false,
}: {
	compact?: boolean;
	wide?: boolean;
}) {
	const { groups, group, switchGroup } = useAuth();
	const unread = useGroupUnread();
	const [open, setOpen] = useState(false);
	const navigate = useNavigate();
	const elsewhere = groups.some((g) => g.id !== group?.id && (unread.get(g.id) ?? 0) > 0);
	const label = group ? `Group: ${group.name}. Switch group` : "Groups";

	return (
		<>
			<button
				type="button"
				onClick={() => setOpen(true)}
				aria-label={elsewhere ? `${label}, new messages in another group` : label}
				title={label}
				className={`relative flex items-center gap-2 text-sm hover:bg-panel-2 active:bg-panel-2 ${wide ? "min-h-11 w-full rounded-xl border border-line bg-panel px-3 text-left" : "h-9 max-w-40 min-w-9 rounded-full border border-line bg-panel/80 pr-2.5 pl-1.5 android:h-10"}`}
			>
				<span className={wide ? "text-2xl" : "text-xl leading-none"} aria-hidden>
					{group?.emoji ?? "👥"}
				</span>
				<span
					className={`min-w-0 flex-1 truncate font-semibold ${compact ? "sr-only" : ""} ${wide ? "" : "max-[359px]:sr-only"}`}
				>
					{group?.name ?? "Groups"}
				</span>
				<ChevronDown className="size-3.5 shrink-0 text-muted" />
				{elsewhere && (
					<span
						aria-hidden
						className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-hero ring-2 ring-ink"
					/>
				)}
			</button>
			{/* Out of the header: its backdrop blur would trap a fixed-position sheet inside it. */}
			{open &&
				createPortal(
					<Sheet title="Your groups" onClose={() => setOpen(false)}>
						{groups.length === 0 && (
							<p className="text-sm text-muted">You're not in a group yet.</p>
						)}
						<ul className="space-y-1">
							{groups.map((g) => {
								const n = unread.get(g.id) ?? 0;
								const current = g.id === group?.id;
								return (
									<li key={g.id}>
										<button
											type="button"
											aria-current={current ? "true" : undefined}
											onClick={() => {
												switchGroup(g.id);
												setOpen(false);
											}}
											className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2 text-left ${current ? "border-gold/60 bg-gold/10" : "border-line hover:bg-panel-2"}`}
										>
											<span className="text-2xl" aria-hidden>
												{g.emoji}
											</span>
											<span className="mr-auto min-w-0">
												<span className="block truncate font-semibold">{g.name}</span>
												<span className="text-xs text-muted">
													{current ? "Showing now" : g.role === "admin" ? "You run it" : "Member"}
												</span>
											</span>
											{n > 0 && (
												<span className="rounded-full bg-hero px-2 text-xs leading-5 font-bold text-white">
													{n > 99 ? "99+" : n}
													<span className="sr-only"> unread</span>
												</span>
											)}
										</button>
									</li>
								);
							})}
						</ul>
						<div className="flex flex-wrap gap-2 pt-1">
							<button
								type="button"
								onClick={() => {
									setOpen(false);
									void navigate("/groups");
								}}
								className="min-h-10 rounded-lg border border-line bg-panel-2 px-3 text-sm font-semibold hover:border-zinc-500"
							>
								Manage groups
							</button>
							<button
								type="button"
								onClick={() => {
									setOpen(false);
									void navigate("/friends");
								}}
								className="min-h-10 rounded-lg border border-line bg-panel-2 px-3 text-sm font-semibold hover:border-zinc-500"
							>
								Friends
							</button>
						</div>
					</Sheet>,
					document.body,
				)}
		</>
	);
}

/** Shown in place of a page that's about a group, for someone who isn't in one. */
export function NoGroup({ level = "h1" }: { level?: "h1" | "h2" }) {
	const Title = level;
	return (
		<Card className="mx-auto max-w-lg space-y-3">
			<Title className="font-display text-3xl tracking-wide uppercase">Find your crew</Title>
			<p className="text-sm text-zinc-300">
				Queues, polls, parties, leaderboards and the chat room all belong to a group. Start one and
				invite your friends, or ask a friend who runs one to add you.
			</p>
			<div className="flex flex-wrap gap-2">
				<Link
					to="/groups"
					className="inline-flex min-h-10 items-center rounded-lg bg-hero px-4 text-sm font-semibold text-white hover:bg-hero-dark"
				>
					Start a group
				</Link>
				<Link
					to="/friends"
					className="inline-flex min-h-10 items-center rounded-lg border border-line bg-panel-2 px-4 text-sm font-semibold hover:border-zinc-500"
				>
					Add friends
				</Link>
			</div>
		</Card>
	);
}

// Pages about the active group (everything else works without one).
const GROUP_PAGES = [
	/^\/lists(\/polls|\/pick)?\/?$/,
	/^\/parties/,
	/^\/leaderboards/,
	/^\/activity/,
	/^\/quiz/,
	/^\/chat\/?$/,
	/^\/chat\/threads/,
	/^\/chat\/t\//,
	/^\/tiers\/group/,
	/^\/review\/\d+\/?$/,
];

export const needsGroup = (pathname: string) => GROUP_PAGES.some((r) => r.test(pathname));
