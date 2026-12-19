import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import type { AdminUser } from "../../../shared/api.ts";
import { api } from "../../api.ts";
import { useAuth } from "../../auth.tsx";
import { Button, Card, ErrorNote, Pill, Spinner, inputClass } from "../../components/ui.tsx";

type NewMemberInvite = {
	id: number;
	email: string;
	displayName: string | null;
	emoji: string | null;
	expiresAt: number;
};
type UsersResponse = { users: Array<AdminUser>; invites: Array<NewMemberInvite> };
type CreatedInvite = { link: string; expiresAt: number; email: string };

export function Members() {
	const { me } = useAuth();
	const [data, setData] = useState<UsersResponse | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [created, setCreated] = useState<CreatedInvite | null>(null);
	const [invitingId, setInvitingId] = useState<number | null>(null);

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

	function revokeInvite(id: number | undefined) {
		if (id !== undefined) {
			void run(() => api("POST", `/admin/invites/${id}/revoke`));
		}
	}

	async function invite(body: {
		email: string;
		userId?: number;
		displayName?: string;
		emoji?: string;
	}) {
		setError(null);
		try {
			const res = await api<{ link: string; expiresAt: number }>("POST", "/admin/invites", body);
			setCreated({ ...res, email: body.email });
			setInvitingId(null);
			load();
			return true;
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "Could not create invite");
			return false;
		}
	}

	if (!data) {
		return error ? <ErrorNote error={error} /> : <Spinner />;
	}

	return (
		<div className="space-y-4">
			<ErrorNote error={error} />
			{created && <InviteCreated invite={created} onClose={() => setCreated(null)} />}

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
										{u.claimed
											? u.email
											: u.pendingInvite
												? `Invited: ${u.pendingInvite.email}`
												: "Placeholder profile"}
									</p>
								</div>
								<div className="flex flex-wrap items-center gap-2">
									{u.role === "admin" ? <Pill tone="gold">admin</Pill> : <Pill>member</Pill>}
									{!u.claimed && u.pendingInvite && <Pill tone="hero">invite pending</Pill>}
								</div>
							</div>
							<div className="flex flex-wrap gap-2">
								{!u.claimed && (
									<Button
										variant="ghost"
										onClick={() => setInvitingId(invitingId === u.id ? null : u.id)}
									>
										{u.pendingInvite ? "Resend invite" : "Invite"}
									</Button>
								)}
								{u.pendingInvite && (
									<Button variant="danger" onClick={() => revokeInvite(u.pendingInvite?.id)}>
										Revoke invite
									</Button>
								)}
								{u.claimed && u.id !== me?.id && (
									<Button
										variant="ghost"
										onClick={() =>
											run(() =>
												api("PATCH", `/admin/users/${u.id}/role`, {
													role: u.role === "admin" ? "member" : "admin",
												}),
											)
										}
									>
										{u.role === "admin" ? "Remove admin" : "Make admin"}
									</Button>
								)}
							</div>
							{invitingId === u.id && (
								<InviteForm
									placeholder={`${u.displayName.toLowerCase()}@example.com`}
									defaultEmail={u.pendingInvite?.email}
									onSubmit={(email) => invite({ email, userId: u.id })}
								/>
							)}
						</li>
					))}
				</ul>
			</Card>

			{data.invites.length > 0 && (
				<Card>
					<h2 className="mb-2 text-sm font-semibold tracking-wide text-muted uppercase">
						Pending new-member invites
					</h2>
					<ul className="space-y-2">
						{data.invites.map((i) => (
							<li key={i.id} className="flex items-center justify-between gap-3 text-sm">
								<span>
									{i.emoji} {i.displayName} · <span className="text-muted">{i.email}</span>
								</span>
								<Button variant="danger" onClick={() => revokeInvite(i.id)}>
									Revoke
								</Button>
							</li>
						))}
					</ul>
				</Card>
			)}

			<NewMemberForm onSubmit={invite} />
		</div>
	);
}

function InviteForm({
	onSubmit,
	placeholder,
	defaultEmail,
}: {
	onSubmit: (email: string) => Promise<boolean>;
	placeholder: string;
	defaultEmail?: string;
}) {
	const [email, setEmail] = useState(defaultEmail ?? "");
	const [busy, setBusy] = useState(false);
	async function submit(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		await onSubmit(email);
		setBusy(false);
	}
	return (
		<form onSubmit={submit} className="flex flex-col gap-2 sm:flex-row">
			<input
				type="email"
				required
				value={email}
				onChange={(e) => setEmail(e.target.value)}
				placeholder={placeholder}
				aria-label="Email to invite"
				className={inputClass}
			/>
			<Button type="submit" disabled={busy}>
				{busy ? "Sending…" : "Send invite"}
			</Button>
		</form>
	);
}

function NewMemberForm({
	onSubmit,
}: {
	onSubmit: (body: { email: string; displayName: string; emoji: string }) => Promise<boolean>;
}) {
	const [email, setEmail] = useState("");
	const [displayName, setDisplayName] = useState("");
	const [emoji, setEmoji] = useState("🦸");
	const [busy, setBusy] = useState(false);

	async function submit(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		if (await onSubmit({ email, displayName, emoji })) {
			setEmail("");
			setDisplayName("");
		}
		setBusy(false);
	}

	return (
		<Card>
			<h2 className="mb-3 font-semibold">Invite someone new</h2>
			<form onSubmit={submit} className="grid gap-2 sm:grid-cols-[5rem_1fr_1fr_auto]">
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
				<input
					type="email"
					value={email}
					onChange={(e) => setEmail(e.target.value)}
					placeholder="Email"
					aria-label="Email"
					className={inputClass}
					required
				/>
				<Button type="submit" disabled={busy}>
					{busy ? "Sending…" : "Invite"}
				</Button>
			</form>
		</Card>
	);
}

function InviteCreated({ invite, onClose }: { invite: CreatedInvite; onClose: () => void }) {
	const [copied, setCopied] = useState(false);
	return (
		<Card className="border-gold/40 bg-gold/5">
			<p className="text-sm">
				Invite emailed to <strong>{invite.email}</strong>. It works once and expires{" "}
				{new Date(invite.expiresAt).toLocaleDateString(undefined, {
					month: "short",
					day: "numeric",
				})}
				. You can also share the link directly:
			</p>
			<div className="mt-3 flex flex-col gap-2 sm:flex-row">
				<input
					readOnly
					value={invite.link}
					aria-label="Invite link"
					className={`${inputClass} font-mono text-xs`}
				/>
				<Button
					variant="ghost"
					onClick={() => {
						void navigator.clipboard.writeText(invite.link).then(() => setCopied(true));
					}}
				>
					{copied ? "Copied ✓" : "Copy link"}
				</Button>
				<Button variant="ghost" onClick={onClose}>
					Done
				</Button>
			</div>
		</Card>
	);
}
