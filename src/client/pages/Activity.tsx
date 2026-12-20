import { Link } from "react-router";
import { ActivityFeed } from "../components/activity.tsx";
import { Card, Heading } from "../components/ui.tsx";

export function ActivityPage() {
	return (
		<div className="space-y-4">
			<Heading
				sub={
					<>
						Watches, ratings, badges, parties and polls.{" "}
						<Link to="/leaderboards" className="text-gold underline">
							Leaderboards →
						</Link>
					</>
				}
			>
				Activity
			</Heading>
			<Card>
				<ActivityFeed limit={25} paged />
			</Card>
		</div>
	);
}
