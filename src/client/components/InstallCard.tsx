import { useState } from "react";
import { useInstall } from "../pwa.ts";
import { Button, Card } from "./ui.tsx";

const DISMISSED = "mt-install-dismissed";

/**
 * "Add to your home screen". On Home it's dismissible and hides when there's nothing to do; on
 * the Account page it always explains the state.
 */
export function InstallCard({ dismissible = false }: { dismissible?: boolean }) {
	const { state, install } = useInstall();
	const [dismissed, setDismissed] = useState(
		() => dismissible && localStorage.getItem(DISMISSED) === "1",
	);
	if (dismissible && (dismissed || state === "installed" || state === "unavailable")) {
		return null;
	}
	return (
		<Card className="flex flex-wrap items-center gap-3">
			<img src="/icon-192.png" alt="" width={44} height={44} className="size-11 rounded-xl" />
			<div className="min-w-48 flex-1 text-sm">
				<h2 className="font-semibold">Get the app</h2>
				{state === "installed" && <p className="text-muted">Installed. You're using the app.</p>}
				{state === "prompt" && (
					<p className="text-muted">
						Install Marvel Tracker for a full-screen app on your home screen.
					</p>
				)}
				{state === "ios" && (
					<p className="text-muted">
						In Safari, tap <span aria-label="the Share button">Share ⬆️</span>, then{" "}
						<span className="text-zinc-100">Add to Home Screen</span>.
					</p>
				)}
				{state === "unavailable" && (
					<p className="text-muted">
						Open this site in Chrome, Edge or Safari on your phone and add it to your home screen.
					</p>
				)}
			</div>
			<div className="flex gap-2">
				{state === "prompt" && <Button onClick={install}>Install</Button>}
				{dismissible && (
					<Button
						variant="ghost"
						onClick={() => {
							localStorage.setItem(DISMISSED, "1");
							setDismissed(true);
						}}
					>
						Not now
					</Button>
				)}
			</div>
		</Card>
	);
}
