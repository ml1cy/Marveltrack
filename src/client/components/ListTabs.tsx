// Tabs across the list pages: queue, polls, the picker, my list, then everyone else's list.
// Kept out of Lists.tsx so Polls doesn't pull in the drag-and-drop code.
import { NavLink } from "react-router";
import type { Member } from "../../shared/api.ts";
import { useAuth } from "../auth.tsx";

const tab = ({ isActive }: { isActive: boolean }) =>
	`rounded-lg px-3 py-2 text-sm font-medium ${isActive ? "bg-panel-2 text-white" : "text-muted hover:text-white"}`;

export function ListTabs({ members }: { members: Array<Member> }) {
	const { me } = useAuth();
	const mine = members.find((m) => m.id === me?.id);
	return (
		<nav
			aria-label="Lists"
			className="relative -mx-4 mb-4 flex items-center gap-1 overflow-x-auto px-4 whitespace-nowrap sm:mx-0 sm:flex-wrap sm:px-0"
		>
			<NavLink to="/lists" end className={tab}>
				Queue
			</NavLink>
			<NavLink to="/lists/polls" className={tab}>
				Polls
			</NavLink>
			<NavLink to="/lists/pick" className={tab}>
				Pick
			</NavLink>
			{mine && (
				<NavLink to={`/lists/${mine.username ?? mine.id}`} className={tab}>
					My list
				</NavLink>
			)}
			{members
				.filter((m) => m.id !== me?.id)
				.map((m) => (
					<NavLink
						key={m.id}
						to={`/lists/${m.username ?? m.id}`}
						className={tab}
						title={`${m.displayName}'s list`}
					>
						<span aria-hidden>{m.emoji}</span>
						<span className="sr-only">{m.displayName}'s list</span>
					</NavLink>
				))}
		</nav>
	);
}
