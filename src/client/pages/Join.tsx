import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { InvitePreview, Me } from "../../shared/api.ts";
import { api } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { USERNAME_HINT, usePasswordFields } from "../components/PasswordFields.tsx";
import { Button, ErrorNote, Spinner, inputClass } from "../components/ui.tsx";
import { AuthShell, Field } from "./Login.tsx";

/** /join?token=… — invite links (pick a username + password) and reset links (new password). */
export function Join() {
	const [params] = useSearchParams();
	const token = params.get("token");
	const navigate = useNavigate();
	const { setMe } = useAuth();
	const [preview, setPreview] = useState<InvitePreview | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [username, setUsername] = useState("");
	const { password, valid, fields } = usePasswordFields(
		preview?.kind === "reset" ? "New password" : "Password",
	);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (!token) {
			return;
		}
		api<InvitePreview>("POST", "/auth/invite/preview", { token })
			.then(setPreview)
			.catch((error_: unknown) =>
				setLoadError(error_ instanceof Error ? error_.message : "This link didn't work"),
			);
	}, [token]);

	async function submit(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		setError(null);
		try {
			const r = await api<{ user: Me }>("POST", "/auth/invite/accept", {
				token,
				username: preview?.kind === "reset" ? undefined : username,
				password,
			});
			setMe(r.user);
			// New members get the welcome tour; a password reset goes straight home.
			void navigate(preview?.kind === "reset" ? "/" : "/welcome", { replace: true });
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "Something went wrong");
		} finally {
			setBusy(false);
		}
	}

	const problem = token ? loadError : "This link is missing its token.";
	if (problem) {
		return (
			<AuthShell>
				<div className="space-y-3 text-center">
					<p className="text-4xl" aria-hidden>
						🫠
					</p>
					<p className="text-sm text-red-200">{problem}</p>
					<Link to="/login" className="inline-block text-sm font-semibold text-gold underline">
						Go to sign in
					</Link>
				</div>
			</AuthShell>
		);
	}
	if (!preview) {
		return (
			<AuthShell>
				<Spinner label="Checking your link" />
			</AuthShell>
		);
	}

	const isReset = preview.kind === "reset";
	return (
		<AuthShell>
			<form onSubmit={submit} className="space-y-4">
				<div className="text-center">
					<p className="text-5xl" aria-hidden>
						{preview.emoji}
					</p>
					<h2 className="mt-2 text-lg font-semibold">
						{isReset
							? `Reset password for ${preview.username ?? preview.displayName}`
							: `Welcome, ${preview.displayName}!`}
					</h2>
					<p className="text-sm text-muted">
						{isReset ? "Pick a new password." : "Pick a username and password to finish joining."}
					</p>
					{!isReset && preview.carriedOver > 0 && (
						<p className="mt-3 rounded-lg bg-panel-2 px-3 py-2 text-sm">
							{preview.carriedOver} {preview.carriedOver === 1 ? "watch" : "watches"} from the
							group-chat list {preview.carriedOver === 1 ? "is" : "are"} already on your profile.
						</p>
					)}
				</div>
				{!isReset && (
					<Field label="Username" hint={USERNAME_HINT}>
						<input
							required
							autoComplete="username"
							autoCapitalize="none"
							autoCorrect="off"
							spellCheck={false}
							value={username}
							onChange={(e) => setUsername(e.target.value)}
							className={inputClass}
						/>
					</Field>
				)}
				{fields}
				<ErrorNote error={error} />
				<Button type="submit" disabled={busy || !valid} className="w-full">
					{busy ? "Saving…" : isReset ? "Set new password" : "Join"}
				</Button>
			</form>
		</AuthShell>
	);
}
