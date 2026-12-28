// Tabs across the group's "what to watch" pages: the queue, polls and the picker. (Personal lists
// are reached from the You tab and from profiles.) Kept out of Lists.tsx so Polls doesn't pull in
// the drag-and-drop code.
import { NavLink } from "react-router";
import { tabClass, tabsClass } from "./ui.tsx";

export function ListTabs() {
	return (
		<nav aria-label="What to watch" className={tabsClass}>
			<NavLink to="/lists" end className={tabClass}>
				Queue
			</NavLink>
			<NavLink to="/lists/polls" className={tabClass}>
				Polls
			</NavLink>
			<NavLink to="/lists/pick" className={tabClass}>
				Pick for tonight
			</NavLink>
		</nav>
	);
}
