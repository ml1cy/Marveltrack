import { Link } from "react-router";
import { useState } from "react";
import type { FormEvent } from "react";
import { api } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { usePasswordFields } from "../components/PasswordFields.tsx";
import { Button, Card, ErrorNote, Heading, inputClass } from "../components/ui.tsx";
import { Field } from "./Login.tsx";

export function Account() {
	const { me, logout } = useAuth();
	const [current, setCurrent] = useState("");
	const { password, valid, fields } = usePasswordFields("New password");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [done, setDone] = useState(false);

	async function submit(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		setError(null);
		setDone(false);
		try {
			await api("POST", "/auth/password", { currentPassword: current, newPassword: password });
			setDone(true);
			setCurrent("");
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "Something went wrong");
		} finally {
			setBusy(false);
		}
	}

	return (
		<div className="space-y-4">
			<Heading sub={`Signed in as ${me?.username ?? ""}`}>
				{me?.displayName} {me?.emoji}
			</Heading>
			{me?.role === "admin" && (
				<Card className="flex flex-wrap items-center justify-between gap-3 sm:hidden">
					<p className="text-sm text-muted">Invites, members and the catalog import.</p>
					<Link
						to="/admin"
						className="rounded-lg bg-panel-2 px-4 py-2 text-sm font-semibold hover:bg-line"
					>
						🛡️ Admin
					</Link>
				</Card>
			)}
			<Card>
				<h2 className="mb-3 font-semibold">Change password</h2>
				<form onSubmit={submit} className="max-w-sm space-y-4">
					<Field label="Current password">
						<input
							type="password"
							required
							autoComplete="current-password"
							value={current}
							onChange={(e) => setCurrent(e.target.value)}
							className={inputClass}
						/>
					</Field>
					{fields}
					<ErrorNote error={error} />
					{done && (
						<p role="status" className="text-sm text-emerald-300">
							Password changed. Other devices have been signed out.
						</p>
					)}
					<Button type="submit" disabled={busy || !valid}>
						{busy ? "Saving…" : "Change password"}
					</Button>
				</form>
			</Card>
			<Button variant="ghost" onClick={() => logout()}>
				Sign out
			</Button>
		</div>
	);
}
