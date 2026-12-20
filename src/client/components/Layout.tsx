import { NavLink, Outlet, useLocation } from "react-router";
import { useAuth } from "../auth.tsx";

export function Layout() {
	const { me } = useAuth();
	const { pathname } = useLocation();
	const meLink = me ? [{ to: `/u/${me.username ?? me.id}`, label: "Me", icon: me.emoji }] : [];
	const common = [
		{ to: "/", label: "Home", icon: "🏠" },
		{ to: "/catalog", label: "Catalog", icon: "🎬" },
		{ to: "/lists", label: "Lists", icon: "📋" },
		{ to: "/parties", label: "Parties", icon: "🍿" },
	];
	// Phones get one "Ranks" tab for leaderboards and tier lists (each page links to the other).
	const links = [...common, { to: "/leaderboards", label: "Ranks", icon: "🏆" }, ...meLink];
	// Admin stays in the top nav; on phones it's reached from the Account page.
	const topLinks = [
		...common,
		{ to: "/leaderboards", label: "Leaderboards", icon: "🏆" },
		{ to: "/tiers", label: "Tiers", icon: "🏅" },
		...meLink,
		...(me?.role === "admin" ? [{ to: "/admin", label: "Admin", icon: "🛡️" }] : []),
	];
	const ranksActive = pathname.startsWith("/leaderboards") || pathname.startsWith("/tiers");

	return (
		<div className="mx-auto flex min-h-dvh max-w-5xl flex-col">
			<header className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-ink/90 px-4 py-3 backdrop-blur">
				<NavLink to="/" className="font-display text-2xl tracking-wider uppercase">
					<span className="text-hero">Marvel</span> Tracker
				</NavLink>
				<nav className="hidden gap-1 sm:flex" aria-label="Main">
					{topLinks.map((l) => (
						<NavLink
							key={l.to}
							to={l.to}
							end={l.to === "/"}
							className={({ isActive }) =>
								`rounded-lg px-3 py-2 text-sm font-medium ${isActive ? "bg-panel-2 text-white" : "text-muted hover:text-white"}`
							}
						>
							{l.label}
						</NavLink>
					))}
				</nav>
				{me && (
					<NavLink
						to="/account"
						className="flex items-center gap-2 rounded-lg px-2 py-1 text-sm text-muted hover:text-white"
						title="Account"
					>
						<span className="text-2xl" aria-hidden>
							{me.emoji}
						</span>
						<span className="hidden sm:inline">{me.username}</span>
					</NavLink>
				)}
			</header>

			<main className="flex-1 px-4 pt-4 pb-24 sm:pb-8">
				<Outlet />
			</main>

			{/* Thumb-friendly nav on phones. */}
			<nav
				aria-label="Main"
				className="fixed inset-x-0 bottom-0 z-10 flex border-t border-line bg-ink/95 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden"
			>
				{links.map((l) => (
					<NavLink
						key={l.to}
						to={l.to}
						end={l.to === "/"}
						className={({ isActive }) =>
							`flex flex-1 flex-col items-center gap-0.5 py-2 text-xs ${isActive || (l.to === "/leaderboards" && ranksActive) ? "text-white" : "text-muted"}`
						}
					>
						<span className="text-xl" aria-hidden>
							{l.icon}
						</span>
						{l.label}
					</NavLink>
				))}
			</nav>
		</div>
	);
}
