import { useCallback, useEffect, useState } from "react";
import type { NoticeKind, PushPrefs, PushSettings } from "../../shared/api.ts";
import { NOTICE_KINDS } from "../../shared/api.ts";
import { api } from "../api.ts";
import { currentSubscription, permission, pushSupport, turnOff, turnOn } from "../push.ts";
import { Button, Card, ErrorNote } from "./ui.tsx";

const KIND: Record<NoticeKind, { label: string; hint: string }> = {
	dms: { label: "Direct messages", hint: "When a friend messages you" },
	threads: { label: "Discussions you follow", hint: "New posts, never the text, so no spoilers" },
	crew: { label: "Group chat rooms", hint: "Every message in your groups' rooms" },
	parties: {
		label: "Watch parties",
		hint: "New parties, and a reminder before ones you're going to",
	},
	polls: { label: "Polls", hint: "New polls and how they ended" },
	quiz: { label: "Quiz invites", hint: "When someone opens a quiz lobby" },
	releases: { label: "New releases", hint: "When something on the list comes out" },
	friends: { label: "Friends and groups", hint: "Friend requests, and invitations to a group" },
	online: {
		label: "Friends coming online",
		hint: "In the app only, when they've been away a while",
	},
	badges: { label: "Badges you earn", hint: "In the app only, the moment you earn one" },
};

type State = {
	settings: PushSettings | null;
	// This device's endpoint, when it's subscribed in the browser.
	endpoint: string | null;
	error: string | null;
	reload: () => Promise<void>;
	setSettings: (s: PushSettings) => void;
};

type Loaded = { settings: PushSettings; endpoint: string | null };

async function load(): Promise<Loaded> {
	const [settings, sub] = await Promise.all([
		api<PushSettings>("GET", "/push"),
		pushSupport() === "ok" ? currentSubscription() : Promise.resolve(null),
	]);
	return { settings, endpoint: sub?.endpoint ?? null };
}

function usePush(): State {
	const [settings, setSettings] = useState<PushSettings | null>(null);
	const [endpoint, setEndpoint] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const apply = useCallback((loaded: Loaded) => {
		setSettings(loaded.settings);
		setEndpoint(loaded.endpoint);
	}, []);
	const reload = useCallback(async () => apply(await load()), [apply]);
	useEffect(() => {
		load()
			.then(apply)
			.catch((error_: unknown) =>
				setError(error_ instanceof Error ? error_.message : "Couldn't load notifications"),
			);
	}, [apply]);
	return { settings, endpoint, error, reload, setSettings };
}

const onHere = (s: PushSettings | null, endpoint: string | null) =>
	permission() === "granted" &&
	endpoint !== null &&
	Boolean(s?.devices.some((d) => d.endpoint === endpoint));

/** Account page: this device on or off, a test, what to be told about, and other devices. */
export function NotificationSettings() {
	const { settings, endpoint, error: loadError, reload, setSettings } = usePush();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const support = pushSupport();
	const here = onHere(settings, endpoint);

	async function run(work: () => Promise<string | null>) {
		setBusy(true);
		setError(null);
		setNotice(null);
		try {
			setNotice(await work());
			await reload();
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "Something went wrong");
		} finally {
			setBusy(false);
		}
	}

	async function toggle(kind: NoticeKind, on: boolean) {
		if (!settings) {
			return;
		}
		const before = settings.prefs;
		setSettings({ ...settings, prefs: { ...before, [kind]: on } });
		try {
			const { prefs } = await api<{ prefs: PushPrefs }>("PUT", "/push/prefs", { [kind]: on });
			setSettings({ ...settings, prefs });
		} catch (error_) {
			setSettings({ ...settings, prefs: before });
			setError(error_ instanceof Error ? error_.message : "Couldn't save that");
		}
	}

	const others = settings?.devices.filter((d) => d.endpoint !== endpoint) ?? [];

	return (
		<Card className="space-y-4">
			<h2 id="notifications" className="scroll-mt-28 font-semibold">
				Notifications
			</h2>
			{loadError && <ErrorNote error={loadError} />}
			{settings && !settings.enabled && (
				<p className="text-sm text-muted">
					Push notifications aren't set up on this server yet, but pop-ups in the app work.
				</p>
			)}
			{settings?.enabled && (
				<>
					<div className="flex flex-wrap items-center gap-3">
						<p className="mr-auto min-w-0 flex-1 text-sm text-muted">
							<DeviceState support={support} here={here} />
						</p>
						{support === "ok" && permission() !== "denied" && !here && (
							<Button
								disabled={busy}
								onClick={() =>
									run(async () => {
										const choice = await turnOn(settings.publicKey ?? "");
										// The state line says it; nothing more to add.
										return choice === "denied" ? "Notifications were blocked." : null;
									})
								}
							>
								{busy ? "Turning on…" : "Turn on notifications"}
							</Button>
						)}
						{here && (
							<>
								<Button
									variant="ghost"
									disabled={busy}
									onClick={() =>
										run(async () => {
											await api("POST", "/push/test");
											return "Sent. It should show up in a few seconds.";
										})
									}
								>
									Send a test
								</Button>
								<Button
									variant="ghost"
									disabled={busy}
									onClick={() =>
										run(async () => {
											await turnOff();
											return null;
										})
									}
								>
									Turn off
								</Button>
							</>
						)}
					</div>
					<ErrorNote error={error} />
					{notice && (
						<p role="status" className="text-sm text-emerald-300">
							{notice}
						</p>
					)}

					{others.length > 0 && (
						<div className="space-y-1">
							<h3 className="text-sm font-semibold">Your other devices</h3>
							<ul className="divide-y divide-line">
								{others.map((d) => (
									<li key={d.id} className="flex items-center gap-3 py-2 text-sm">
										<span className="mr-auto">
											{d.label ?? "A browser"}
											<span className="block text-xs text-muted">
												On since {new Date(d.createdAt).toLocaleDateString()}
											</span>
										</span>
										<Button
											variant="ghost"
											disabled={busy}
											aria-label={`Stop notifications on ${d.label ?? "that browser"}`}
											onClick={() =>
												run(async () => {
													await api("DELETE", `/push/subscriptions/${d.id}`);
													return null;
												})
											}
										>
											Remove
										</Button>
									</li>
								))}
							</ul>
						</div>
					)}
				</>
			)}
			{settings && (
				<>
					<fieldset className="space-y-1">
						<legend className="mb-1 text-sm font-semibold">Tell me about</legend>
						<p className="mb-1 text-sm text-muted">
							Pops up while the app is open, and as a notification on devices where they're on.
							These choices apply to all your devices.
						</p>
						<ul className="grid gap-1 sm:grid-cols-2">
							{NOTICE_KINDS.map((kind) => (
								<li key={kind}>
									<label className="flex min-h-12 cursor-pointer items-start gap-3 rounded-lg px-2 py-1.5 hover:bg-panel-2">
										<input
											type="checkbox"
											className="mt-1 size-4 shrink-0 accent-hero"
											checked={settings.prefs[kind]}
											onChange={(e) => void toggle(kind, e.target.checked)}
										/>
										<span className="text-sm">
											{KIND[kind].label}
											<span className="block text-xs text-muted">{KIND[kind].hint}</span>
										</span>
									</label>
								</li>
							))}
						</ul>
					</fieldset>
				</>
			)}
		</Card>
	);
}

function DeviceState({
	support,
	here,
}: {
	support: ReturnType<typeof pushSupport>;
	here: boolean;
}) {
	if (here) {
		return <>On for this device.</>;
	}
	switch (support) {
		case "ios-install":
			return (
				<>
					On iPhone and iPad, add the app to your Home Screen first (Share ⬆️, then Add to Home
					Screen), open it from there, and turn notifications on.
				</>
			);
		case "unsupported":
			return <>This browser can't show notifications. Try Chrome, Edge, Firefox or Safari.</>;
		case "no-worker":
			return <>Notifications only work in the built app, not the dev server.</>;
		default:
			return permission() === "denied" ? (
				<>
					Notifications are blocked for this site. Allow them in your browser or phone settings,
					then come back here.
				</>
			) : (
				<>Off for this device. Get party reminders, messages and quiz invites as they happen.</>
			);
	}
}

const DISMISSED = "mt-notify-dismissed";

/** Home: a nudge to turn notifications on, until they're on here or dismissed. */
export function NotifyCard() {
	const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISSED) === "1");
	const worth = !dismissed && pushSupport() === "ok" && permission() === "default";
	const [settings, setSettings] = useState<PushSettings | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	useEffect(() => {
		if (worth) {
			api<PushSettings>("GET", "/push")
				.then(setSettings)
				.catch(() => undefined);
		}
	}, [worth]);
	if (!worth || !settings?.enabled || !settings.publicKey) {
		return null;
	}
	const key = settings.publicKey;
	const hide = () => {
		localStorage.setItem(DISMISSED, "1");
		setDismissed(true);
	};
	return (
		<Card className="flex flex-wrap items-center gap-3">
			<span aria-hidden className="grid size-11 place-items-center rounded-xl bg-panel-2 text-2xl">
				🔔
			</span>
			{/* Wide enough before the buttons wrap underneath, so the text doesn't get squeezed. */}
			<div className="min-w-48 flex-1 text-sm">
				<h2 className="font-semibold">Get notified</h2>
				<p className="text-muted">Party reminders, messages and quiz invites, as they happen.</p>
				<ErrorNote error={error} />
			</div>
			<div className="flex gap-2">
				<Button
					disabled={busy}
					onClick={async () => {
						setBusy(true);
						setError(null);
						try {
							await turnOn(key);
							// Whatever they chose, the browser won't ask again from here.
							hide();
						} catch (error_) {
							setError(error_ instanceof Error ? error_.message : "Couldn't turn them on");
						} finally {
							setBusy(false);
						}
					}}
				>
					Turn on
				</Button>
				<Button variant="ghost" onClick={hide}>
					Not now
				</Button>
			</div>
		</Card>
	);
}
