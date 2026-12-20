import { NavLink, Outlet } from "react-router";
import { Heading } from "../../components/ui.tsx";

export function AdminLayout() {
	const tabs = [
		{ to: "/admin", label: "Members & invites", end: true },
		{ to: "/admin/catalog", label: "Catalog", end: false },
		{ to: "/admin/import", label: "Import review", end: false },
		{ to: "/admin/discord", label: "Discord", end: false },
		{ to: "/admin/quiz", label: "Quiz", end: false },
	];
	return (
		<div>
			<Heading sub="Members, the catalog and TMDB, the original import, Discord and quiz questions.">
				Admin
			</Heading>
			<nav
				className="mb-4 flex gap-1 overflow-x-auto rounded-xl border border-line bg-panel p-1"
				aria-label="Admin"
			>
				{tabs.map((t) => (
					<NavLink
						key={t.to}
						to={t.to}
						end={t.end}
						className={({ isActive }) =>
							`flex-1 rounded-lg px-3 py-2 text-center text-sm font-medium whitespace-nowrap ${isActive ? "bg-hero text-white" : "text-muted hover:text-white"}`
						}
					>
						{t.label}
					</NavLink>
				))}
			</nav>
			<Outlet />
		</div>
	);
}
