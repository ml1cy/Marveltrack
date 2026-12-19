import { useState } from "react";
import type { FormEvent } from "react";
import { Navigate } from "react-router";
import type { Me } from "../../shared/api.ts";
import { api } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { USERNAME_HINT, usePasswordFields } from "../components/PasswordFields.tsx";
import { Button, ErrorNote, inputClass } from "../components/ui.tsx";
import { AuthShell, Field } from "./Login.tsx";

/** First run: whoever has the SETUP_CODE secret claims the admin profile. */
export function Setup() {
	const { me, setMe } = useAuth();
	const [code, setCode] = useState("");
	const [username, setUsername] = useState("");
	const { password, valid, fields } = usePasswordFields();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	// Also the hand-off after a successful setup: the new admin lands on the admin screen.
	if (me) {
		return <Navigate to={me.role === "admin" ? "/admin" : "/"} replace />;
	}

	async function submit(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		setError(null);
		try {
			const r = await api<{ user: Me }>("POST", "/auth/setup", { code, username, password });
			setMe(r.user);
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "Something went wrong");
		} finally {
			setBusy(false);
		}
	}

	return (
		<AuthShell>
			<form onSubmit={submit} className="space-y-4">
				<div>
					<h2 className="text-lg font-semibold">First-time setup</h2>
					<p className="text-sm text-muted">
						Create the admin account. You'll need the setup code.
					</p>
				</div>
				<Field label="Setup code">
					<input
						required
						autoComplete="off"
						value={code}
						onChange={(e) => setCode(e.target.value)}
						className={inputClass}
					/>
				</Field>
				<Field label="Username" hint={USERNAME_HINT}>
					<input
						required
						autoComplete="username"
						autoCapitalize="none"
						spellCheck={false}
						value={username}
						onChange={(e) => setUsername(e.target.value)}
						className={inputClass}
					/>
				</Field>
				{fields}
				<ErrorNote error={error} />
				<Button type="submit" disabled={busy || !valid} className="w-full">
					{busy ? "Creating…" : "Create admin account"}
				</Button>
			</form>
		</AuthShell>
	);
}
