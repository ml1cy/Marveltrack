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
import { GroupTiers, MyTiers, UserTiers } from "./pages/Tiers.tsx";
import { GroupQueue, MemberList } from "./pages/Lists.tsx";
import { PartiesPage } from "./pages/Parties.tsx";
import { PollsPage } from "./pages/Polls.tsx";
import { Join } from "./pages/Join.tsx";
import { Setup } from "./pages/Setup.tsx";
import { AdminLayout } from "./pages/admin/Admin.tsx";
import { ImportReview } from "./pages/admin/ImportReview.tsx";
import { Members } from "./pages/admin/Members.tsx";
import { DiscordAdmin } from "./pages/admin/Discord.tsx";
import { LeaderboardsPage } from "./pages/Leaderboards.tsx";
import { ActivityPage } from "./pages/Activity.tsx";

function RequireUser() {
	const { me, loading } = useAuth();
	if (loading) {
		return <Spinner />;
	}
	return me ? <Outlet /> : <Navigate to="/login" replace />;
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
		children: [
			{
				element: <Layout />,
				children: [
					{ index: true, element: <Home /> },
					{ path: "catalog", element: <Catalog /> },
					{ path: "t/:slug", element: <TitlePage /> },
					{ path: "u/:user", element: <Profile /> },
					{ path: "tiers", element: <MyTiers /> },
					{ path: "tiers/group", element: <GroupTiers /> },
					{ path: "tiers/:user", element: <UserTiers /> },
					{ path: "lists", element: <GroupQueue /> },
					{ path: "lists/polls", element: <PollsPage /> },
					{ path: "lists/:user", element: <MemberList /> },
					{ path: "parties", element: <PartiesPage /> },
					{ path: "leaderboards", element: <LeaderboardsPage /> },
					{ path: "activity", element: <ActivityPage /> },
					{ path: "account", element: <Account /> },
					{
						path: "admin",
						element: <RequireAdmin />,
						children: [
							{
								element: <AdminLayout />,
								children: [
									{ index: true, element: <Members /> },
									{ path: "import", element: <ImportReview /> },
									{ path: "discord", element: <DiscordAdmin /> },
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
