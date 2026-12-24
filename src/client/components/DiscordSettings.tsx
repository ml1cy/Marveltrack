import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import type { DiscordEvent, DiscordSettings } from "../../shared/api.ts";
import { DISCORD_EVENTS, DISCORD_WEBHOOK_PATTERN } from "../../shared/api.ts";
import { api } from "../api.ts";
import { Button, Card, ErrorNote, Pill, Spinner, inputClass } from "./ui.tsx";

const EVENT_LABEL: Record<DiscordEvent, string> = {
	watched: "Watched something",
	rewatched: "Rewatched something",
	caught_up: "Caught up on several at once",
	rated: "Rated something",
	reviewed: "Wrote a review (never the review text)",
	badge: "Earned a badge",
	joined: "Someone joined the group",
	party_scheduled: "Watch party planned",
	party_completed: "Watch party wrapped up",
	party_reminder: "Party reminder, an hour before",
	poll_opened: "Poll opened",
	poll_closed: "Poll closed",
	quiz_finished: "Quiz results",
	released: "Something upcoming came out",
};

/** A group's Discord channel: the webhook and which events post there. Group admins only. */
export function DiscordSettingsPanel({ groupId }: { groupId: number }) {
	const [settings, setSettings] = useState<DiscordSettings | null>(null);
	const [events, setEvents] = useState<Array<DiscordEvent>>([]);
	const [url, setUrl] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		api<DiscordSettings>("GET", `/groups/${groupId}/discord`)
			.then((s) => {
				setSettings(s);
				setEvents(s.events);
			})
			.catch((error_: unknown) =>
				setError(error_ instanceof Error ? error_.message : "Couldn't load Discord settings"),
			);
	}, [groupId]);

	async function save(
		body: { webhookUrl?: string | null; events: Array<DiscordEvent> },
		done: string,
	) {
		setBusy(true);
		setError(null);
		setNotice(null);
		try {
			const next = await api<DiscordSettings>("PUT", `/groups/${groupId}/discord`, body);
			setSettings(next);
			setEvents(next.events);
			setUrl("");
			setNotice(done);
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "Couldn't save");
		} finally {
			setBusy(false);
		}
	}

	function onSubmit(e: FormEvent) {
		e.preventDefault();
		const trimmed = url.trim();
		if (trimmed && !DISCORD_WEBHOOK_PATTERN.test(trimmed)) {
			setError("Paste a Discord webhook URL (https://discord.com/api/webhooks/…)");
			return;
		}
		void save(trimmed ? { webhookUrl: trimmed, events } : { events }, "Saved.");
	}

	async function test() {
		setBusy(true);
		setError(null);
		setNotice(null);
		try {
			await api("POST", `/groups/${groupId}/discord/test`);
			setNotice("Test message sent. Check the channel.");
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "Couldn't send the test");
		} finally {
			setBusy(false);
		}
	}

	function toggle(ev: DiscordEvent) {
		setEvents((prev) => (prev.includes(ev) ? prev.filter((x) => x !== ev) : [...prev, ev]));
	}

	if (!settings) {
		return error ? <ErrorNote error={error} /> : <Spinner />;
	}

	return (
		<form className="space-y-4" onSubmit={onSubmit}>
			<Card className="space-y-3">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<h3 className="font-semibold">Discord webhook</h3>
					{settings.configured ? (
						<Pill tone="green">connected · id {settings.webhookId}</Pill>
					) : (
						<Pill>not set</Pill>
					)}
				</div>
				<p className="text-sm text-muted">
					In Discord: channel settings → Integrations → Webhooks → New Webhook → Copy Webhook URL.
					The URL is a secret; it's never shown again after saving. Only new activity is posted, not
					history.
				</p>
				<label className="block space-y-1">
					<span className="text-sm">
						{settings.configured ? "Replace webhook URL" : "Webhook URL"}
					</span>
					<input
						type="url"
						inputMode="url"
						autoComplete="off"
						spellCheck={false}
						className={inputClass}
						placeholder="https://discord.com/api/webhooks/…"
						value={url}
						onChange={(e) => setUrl(e.target.value)}
					/>
				</label>
				{settings.configured && (
					<div className="flex flex-wrap gap-2">
						<Button variant="ghost" onClick={test} disabled={busy}>
							Send test message
						</Button>
						<Button
							variant="danger"
							disabled={busy}
							onClick={() => {
								if (window.confirm("Disconnect Discord? Nothing more will be posted.")) {
									void save({ webhookUrl: null, events }, "Discord disconnected.");
								}
							}}
						>
							Disconnect
						</Button>
					</div>
				)}
			</Card>

			<Card className="space-y-3">
				<h3 className="font-semibold">What to post</h3>
				<ul className="grid gap-1 sm:grid-cols-2">
					{DISCORD_EVENTS.map((ev) => (
						<li key={ev}>
							<label className="flex min-h-10 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-panel-2">
								<input
									type="checkbox"
									className="size-4 accent-hero"
									checked={events.includes(ev)}
									onChange={() => toggle(ev)}
								/>
								<span className="text-sm">{EVENT_LABEL[ev]}</span>
							</label>
						</li>
					))}
				</ul>
				<p className="text-xs text-muted">Review text is never sent to Discord, spoilers or not.</p>
			</Card>

			<ErrorNote error={error} />
			{notice && (
				<p role="status" className="text-sm text-emerald-300">
					{notice}
				</p>
			)}
			<Button type="submit" disabled={busy} className="w-full sm:w-auto">
				{busy ? "Saving…" : "Save"}
			</Button>
		</form>
	);
}
