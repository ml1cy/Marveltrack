import { NavLink, Outlet } from "react-router";
import { Heading, tabClass, tabsClass } from "../../components/ui.tsx";

export function AdminLayout() {
	const tabs = [
		{ to: "/admin", label: "Members & invites", end: true },
		{ to: "/admin/catalog", label: "Catalog", end: false },
		{ to: "/admin/import", label: "Import review", end: false },
		{ to: "/admin/quiz", label: "Quiz", end: false },
	];
	return (
		<div>
			<Heading sub="Members, the catalog and TMDB, the original import and quiz questions. Each group sets up its own Discord channel on its page.">
				Admin
			</Heading>
			<nav className={`${tabsClass} overflow-x-auto`} aria-label="Admin">
				{tabs.map((t) => (
					<NavLink
						key={t.to}
						to={t.to}
						end={t.end}
						className={(s) => `${tabClass(s)} shrink-0 px-3`}
					>
						{t.label}
					</NavLink>
				))}
			</nav>
			<Outlet />
		</div>
	);
}
