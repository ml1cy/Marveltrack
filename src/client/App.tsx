import { Navigate, Outlet, RouterProvider, createBrowserRouter } from "react-router";
import { AuthProvider, useAuth } from "./auth.tsx";
import { Layout } from "./components/Layout.tsx";
import { Spinner } from "./components/ui.tsx";
import { Home } from "./pages/Home.tsx";
import { Login } from "./pages/Login.tsx";
import { Account } from "./pages/Account.tsx";
import { Catalog } from "./pages/Catalog.tsx";
import { Profile } from "./pages/Profile.tsx";
import { TitlePage } from "./pages/Title.tsx";
import { PartiesPage } from "./pages/Parties.tsx";
import { PollsPage } from "./pages/Polls.tsx";
import { Join } from "./pages/Join.tsx";
import { Setup } from "./pages/Setup.tsx";
import { LeaderboardsPage } from "./pages/Leaderboards.tsx";
import { ActivityPage } from "./pages/Activity.tsx";
import { CrewHub } from "./pages/Crew.tsx";
import { YouHub } from "./pages/You.tsx";

// Code-split the drag-and-drop pages (dnd-kit) and the admin screens: most visits are
// phones opening Home, the catalog or a title page.
const tiers = () => import("./pages/Tiers.tsx");
const lists = () => import("./pages/Lists.tsx");
const admin = () => import("./pages/admin/Admin.tsx");
const quiz = () => import("./pages/Quiz.tsx");
const chat = () => import("./pages/Chat.tsx");
const catchUp = () => import("./pages/CatchUp.tsx");
const groups = () => import("./pages/Groups.tsx");
const review = () => import("./pages/Review.tsx");

function RequireUser() {
	const { me, loading, unreachable } = useAuth();
	if (loading) {
		return <Spinner />;
	}
	if (!me && unreachable) {
		return <Offline />;
	}
	return me ? <Outlet /> : <Navigate to="/login" replace />;
}

/** Opened from the home screen with no connection: don't bounce a signed-in member to /login. */
function Offline() {
	return (
		<main className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
			<p className="text-5xl" aria-hidden>
				📡
			</p>
			<h1 className="font-display text-3xl tracking-wide uppercase">You're offline</h1>
			<p className="max-w-xs text-sm text-muted">
				Marvel Tracker needs a connection to load what the crew has watched.
			</p>
			<button
				type="button"
				onClick={() => window.location.reload()}
				className="rounded-lg bg-hero px-4 py-2 font-semibold text-white hover:bg-hero-dark"
			>
				Try again
			</button>
		</main>
	);
}

function RequireAdmin() {
	const { me } = useAuth();
	return me?.role === "admin" ? <Outlet /> : <Navigate to="/" replace />;
}

const router = createBrowserRouter([
	{ path: "/login", element: <Login /> },
	{ path: "/setup", element: <Setup /> },
	{ path: "/join", element: <Join /> },
	{
		element: <RequireUser />,
		// Shown while a lazily loaded page's code arrives on the first visit.
		hydrateFallbackElement: <Spinner />,
		children: [
			// The new-member tour has its own focused screen, without the nav.
			{
				path: "welcome",
				lazy: async () => ({ Component: (await import("./pages/Welcome.tsx")).Welcome }),
			},
			// A member's year in review plays full screen, like a story.
			{ path: "review/:year/:user", lazy: async () => ({ Component: (await review()).YearStory }) },
			{
				element: <Layout />,
				children: [
					{ index: true, element: <Home /> },
					{ path: "catalog", element: <Catalog /> },
					{ path: "crew", element: <CrewHub /> },
					{ path: "me", element: <YouHub /> },
					{ path: "t/:slug", element: <TitlePage /> },
					{ path: "u/:user", element: <Profile /> },
					{ path: "tiers", lazy: async () => ({ Component: (await tiers()).MyTiers }) },
					{
						path: "tiers/group",
						lazy: async () => ({ Component: (await tiers()).GroupTiers }),
					},
					{ path: "tiers/:user", lazy: async () => ({ Component: (await tiers()).UserTiers }) },
					{ path: "lists", lazy: async () => ({ Component: (await lists()).GroupQueue }) },
					{ path: "lists/polls", element: <PollsPage /> },
					{
						path: "lists/pick",
						lazy: async () => ({ Component: (await import("./pages/Pick.tsx")).PickPage }),
					},
					{ path: "lists/:user", lazy: async () => ({ Component: (await lists()).MemberList }) },
					{ path: "parties", element: <PartiesPage /> },
					{ path: "leaderboards", element: <LeaderboardsPage /> },
					{ path: "activity", element: <ActivityPage /> },
					{ path: "quiz", lazy: async () => ({ Component: (await quiz()).QuizHubPage }) },
					{ path: "quiz/:code", lazy: async () => ({ Component: (await quiz()).QuizGamePage }) },
					{ path: "chat", lazy: async () => ({ Component: (await chat()).CrewRoomPage }) },
					{ path: "chat/messages", lazy: async () => ({ Component: (await chat()).MessagesPage }) },
					{
						path: "chat/messages/:user",
						lazy: async () => ({ Component: (await chat()).DirectMessagePage }),
					},
					{
						path: "chat/threads",
						lazy: async () => ({ Component: (await chat()).DiscussionsPage }),
					},
					{ path: "chat/t/:ref", lazy: async () => ({ Component: (await chat()).ItemThreadPage }) },
					{ path: "catch-up", lazy: async () => ({ Component: (await catchUp()).CatchUpPage }) },
					{ path: "review/:year", lazy: async () => ({ Component: (await review()).CrewYear }) },
					{ path: "account", element: <Account /> },
					{ path: "groups", lazy: async () => ({ Component: (await groups()).GroupsListPage }) },
					{ path: "groups/:id", lazy: async () => ({ Component: (await groups()).GroupPage }) },
					{
						path: "friends",
						lazy: async () => ({ Component: (await import("./pages/Friends.tsx")).FriendsPage }),
					},
					{
						path: "pranks",
						lazy: async () => ({ Component: (await import("./pages/Pranks.tsx")).PranksPage }),
					},
					{
						path: "admin",
						element: <RequireAdmin />,
						children: [
							{
								lazy: async () => ({ Component: (await admin()).AdminLayout }),
								children: [
									{
										index: true,
										lazy: async () => ({
											Component: (await import("./pages/admin/Members.tsx")).Members,
										}),
									},
									{
										path: "catalog",
										lazy: async () => ({
											Component: (await import("./pages/admin/Catalog.tsx")).CatalogAdmin,
										}),
									},
									{
										path: "import",
										lazy: async () => ({
											Component: (await import("./pages/admin/ImportReview.tsx")).ImportReview,
										}),
									},
									{
										path: "quiz",
										lazy: async () => ({
											Component: (await import("./pages/admin/Quiz.tsx")).QuizAdmin,
										}),
									},
								],
							},
						],
					},
					{ path: "*", element: <Navigate to="/" replace /> },
				],
			},
		],
	},
]);

export function App() {
	return (
		<AuthProvider>
			<RouterProvider router={router} />
		</AuthProvider>
	);
}
