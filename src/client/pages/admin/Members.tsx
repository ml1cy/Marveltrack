import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import type { AdminUser, CreatedLink, NewMemberInvite } from "../../../shared/api.ts";
import { api } from "../../api.ts";
import { useAuth } from "../../auth.tsx";
import { Button, Card, ErrorNote, Pill, Spinner, inputClass } from "../../components/ui.tsx";

type UsersResponse = { users: Array<AdminUser>; invites: Array<NewMemberInvite> };
type ShownLink = CreatedLink & { kind: "invite" | "reset"; who: string };

const shortDate = (ms: number) =>
	new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });

export function Members() {
	const { me } = useAuth();
	const [data, setData] = useState<UsersResponse | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [shown, setShown] = useState<ShownLink | null>(null);

	const load = useCallback(() => {
		api<UsersResponse>("GET", "/admin/users")
			.then(setData)
			.catch((error_: unknown) =>
				setError(error_ instanceof Error ? error_.message : "Could not load members"),
			);
	}, []);
	useEffect(load, [load]);

	async function run(action: () => Promise<void>) {
		setError(null);
		try {
			await action();
			load();
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "Something went wrong");
		}
	}

	function makeLink(kind: "invite" | "reset", who: string, request: () => Promise<CreatedLink>) {
		void run(async () => {
			const link = await request();
			setShown({ ...link, kind, who });
			window.scrollTo({ top: 0, behavior: "smooth" });
		});
	}

	function revoke(id: number) {
		void run(async () => {
			await api("POST", `/admin/invites/${id}/revoke`);
		});
	}

	if (!data) {
		return error ? <ErrorNote error={error} /> : <Spinner />;
	}

	return (
		<div className="space-y-4">
			<ErrorNote error={error} />
			{shown && <LinkCard link={shown} onClose={() => setShown(null)} />}

			<Card className="p-0">
				<ul className="divide-y divide-line">
					{data.users.map((u) => (
						<li key={u.id} className="space-y-3 p-4">
							<div className="flex flex-wrap items-center gap-3">
								<span className="text-3xl" aria-hidden>
									{u.emoji}
								</span>
								<div className="min-w-0 flex-1">
									<p className="font-semibold">
										{u.displayName}{" "}
										{u.id === me?.id && <span className="text-xs text-muted">(you)</span>}
									</p>
									<p className="truncate text-xs text-muted">
										{u.username ? `@${u.username}` : "Hasn't joined yet"}
									</p>
								</div>
								<div className="flex flex-wrap items-center gap-2">
									{u.role === "admin" ? <Pill tone="gold">admin</Pill> : <Pill>member</Pill>}
									{u.pendingInvite && (
										<Pill tone="hero">
											{u.pendingInvite.kind === "reset" ? "reset" : "invite"} link until{" "}
											{shortDate(u.pendingInvite.expiresAt)}
										</Pill>
									)}
								</div>
							</div>
							<div className="flex flex-wrap gap-2">
								{u.claimed ? (
									u.id !== me?.id && (
										<Button
											variant="ghost"
											onClick={() =>
												makeLink("reset", u.displayName, () =>
													api<CreatedLink>("POST", `/admin/users/${u.id}/reset-link`),
												)
											}
										>
											Password reset link
										</Button>
									)
								) : (
									<Button
										variant="ghost"
										onClick={() =>
											makeLink("invite", u.displayName, () =>
												api<CreatedLink>("POST", "/admin/invites", { userId: u.id }),
											)
										}
									>
										{u.pendingInvite ? "New invite link" : "Create invite link"}
									</Button>
								)}
								{u.pendingInvite && (
									<Button variant="danger" onClick={() => revoke(u.pendingInvite?.id ?? 0)}>
										Revoke link
									</Button>
								)}
								{u.claimed && u.id !== me?.id && (
									<Button
										variant="ghost"
										onClick={() =>
											void run(async () => {
												await api("PATCH", `/admin/users/${u.id}/role`, {
													role: u.role === "admin" ? "member" : "admin",
												});
											})
										}
									>
										{u.role === "admin" ? "Remove admin" : "Make admin"}
									</Button>
								)}
							</div>
						</li>
					))}
				</ul>
			</Card>

			{data.invites.length > 0 && (
				<Card>
					<h2 className="mb-2 text-sm font-semibold tracking-wide text-muted uppercase">
						Open invites for new members
					</h2>
					<ul className="space-y-2">
						{data.invites.map((i) => (
							<li key={i.id} className="flex items-center justify-between gap-3 text-sm">
								<span>
									{i.emoji} {i.displayName}{" "}
									<span className="text-muted">· until {shortDate(i.expiresAt)}</span>
								</span>
								<Button variant="danger" onClick={() => revoke(i.id)}>
									Revoke
								</Button>
							</li>
						))}
					</ul>
				</Card>
			)}

			<NewMemberForm
				onSubmit={(body) =>
					makeLink("invite", body.displayName, () =>
						api<CreatedLink>("POST", "/admin/invites", body),
					)
				}
			/>
		</div>
	);
}

function NewMemberForm({
	onSubmit,
}: {
	onSubmit: (body: { displayName: string; emoji: string }) => void;
}) {
	const [displayName, setDisplayName] = useState("");
	const [emoji, setEmoji] = useState("🦸");

	function submit(e: FormEvent) {
		e.preventDefault();
		onSubmit({ displayName, emoji });
		setDisplayName("");
	}

	return (
		<Card>
			<h2 className="mb-3 font-semibold">Invite someone new</h2>
			<form onSubmit={submit} className="grid gap-2 sm:grid-cols-[5rem_1fr_auto]">
				<input
					value={emoji}
					onChange={(e) => setEmoji(e.target.value)}
					aria-label="Emoji"
					className={`${inputClass} text-center text-xl`}
					maxLength={16}
					required
				/>
				<input
					value={displayName}
					onChange={(e) => setDisplayName(e.target.value)}
					placeholder="Name"
					aria-label="Name"
					className={inputClass}
					maxLength={40}
					required
				/>
				<Button type="submit">Create invite link</Button>
			</form>
		</Card>
	);
}

function LinkCard({ link, onClose }: { link: ShownLink; onClose: () => void }) {
	const [copied, setCopied] = useState(false);
	const canShare = typeof navigator.share === "function";
	const message =
		link.kind === "reset"
			? `Reset your Marvel Tracker password: ${link.link}`
			: `Join our Marvel Tracker: ${link.link}`;
	return (
		<Card className="border-gold/40 bg-gold/5">
			<p className="text-sm">
				{link.kind === "reset" ? "Password reset" : "Invite"} link for <strong>{link.who}</strong>.
				Send it to them directly (text or group chat). It works once and expires{" "}
				{shortDate(link.expiresAt)}. It won't be shown again; you can always make a new one.
			</p>
			<div className="mt-3 flex flex-col gap-2 sm:flex-row">
				<input
					readOnly
					value={link.link}
					aria-label="Link"
					className={`${inputClass} font-mono text-xs`}
				/>
				<Button
					variant="ghost"
					onClick={() => {
						void navigator.clipboard.writeText(link.link).then(() => setCopied(true));
					}}
				>
					{copied ? "Copied ✓" : "Copy link"}
				</Button>
				{canShare && (
					<Button
						variant="ghost"
						onClick={() => void navigator.share({ text: message }).catch(() => undefined)}
					>
						Share…
					</Button>
				)}
				<Button variant="ghost" onClick={onClose}>
					Done
				</Button>
			</div>
		</Card>
	);
}
