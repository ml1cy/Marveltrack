// Times in notices, in the viewer's own zone. public/sw.js has a copy (it can't import modules).

/** "today at 8:00 PM", "Sat at 8:00 PM", or with the date when it's more than a week away. */
export function formatWhen(ms: number, nowMs: number): string {
	const at = new Date(ms);
	const now = new Date(nowMs);
	const time = at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
	const days = Math.round(
		(new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime() -
			new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) /
			86_400_000,
	);
	if (days === 0) {
		return `today at ${time}`;
	}
	if (days === 1) {
		return `tomorrow at ${time}`;
	}
	if (days > 1 && days < 7) {
		return `${at.toLocaleDateString(undefined, { weekday: "short" })} at ${time}`;
	}
	return `${at.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })} at ${time}`;
}

/** "Active 5m ago", "Active yesterday"… for someone who isn't online; null if never seen. */
export function lastSeenText(at: number | null, now: number): string | null {
	if (at === null) {
		return null;
	}
	const minutes = Math.max(0, Math.round((now - at) / 60_000));
	if (minutes < 1) {
		return "Active just now";
	}
	if (minutes < 60) {
		return `Active ${minutes}m ago`;
	}
	const hours = Math.round(minutes / 60);
	if (hours < 24) {
		return `Active ${hours}h ago`;
	}
	const days = Math.round(hours / 24);
	if (days === 1) {
		return "Active yesterday";
	}
	if (days < 30) {
		return `Active ${days} days ago`;
	}
	return `Active ${new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
}
