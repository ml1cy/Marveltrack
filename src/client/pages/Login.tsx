import { cloneElement, useEffect, useId, useState } from "react";
import type { FormEvent, ReactElement, ReactNode } from "react";
import { Link, Navigate } from "react-router";
import type { Me } from "../../shared/api.ts";
import { api } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { Button, ErrorNote, inputClass } from "../components/ui.tsx";

export function Login() {
	const { me, setMe } = useAuth();
	const [username, setUsername] = useState("");
	const [password, setPassword] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [setupOpen, setSetupOpen] = useState(false);

	useEffect(() => {
		api<{ available: boolean }>("GET", "/auth/setup")
			.then((r) => setSetupOpen(r.available))
			.catch((_error: unknown) => setSetupOpen(false));
	}, []);

	if (me) {
		return <Navigate to="/" replace />;
	}

	async function submit(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		setError(null);
		try {
			const r = await api<{ user: Me }>("POST", "/auth/login", { username, password });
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
				<Field label="Username">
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
				<Field label="Password">
					<input
						type="password"
						required
						autoComplete="current-password"
						value={password}
						onChange={(e) => setPassword(e.target.value)}
						className={inputClass}
					/>
				</Field>
				<ErrorNote error={error} />
				<Button type="submit" disabled={busy} className="w-full">
					{busy ? "Signing in…" : "Sign in"}
				</Button>
				<p className="text-center text-xs text-muted">
					Invite only. Forgot your password? Ask an admin for a reset link.
				</p>
				{setupOpen && (
					<p className="text-center text-sm">
						<Link to="/setup" className="font-semibold text-gold underline">
							First-time setup
						</Link>
					</p>
				)}
			</form>
		</AuthShell>
	);
}

/** Label + input, with an optional hint linked through aria-describedby (not part of the name). */
export function Field({
	label,
	hint,
	children,
}: {
	label: string;
	hint?: string;
	children: ReactElement<{ "aria-describedby"?: string }>;
}) {
	const hintId = useId();
	return (
		<div className="space-y-1.5">
			<label className="block space-y-1.5">
				<span className="text-sm font-medium">{label}</span>
				{hint ? cloneElement(children, { "aria-describedby": hintId }) : children}
			</label>
			{hint && (
				<p id={hintId} className="text-xs text-muted">
					{hint}
				</p>
			)}
		</div>
	);
}

export function AuthShell({ children }: { children: ReactNode }) {
	return (
		<main className="flex min-h-dvh items-center justify-center bg-[radial-gradient(ellipse_at_top,rgba(229,56,59,0.25),transparent_60%)] p-4">
			<div className="w-full max-w-sm">
				<h1 className="mb-1 text-center font-display text-5xl tracking-wider uppercase">
					<span className="text-hero-light">Marvel</span> Tracker
				</h1>
				<p className="mb-6 text-center text-sm text-muted">Who's seen what, together.</p>
				<div className="rounded-2xl border border-line bg-panel p-6 shadow-2xl shadow-black/50">
					{children}
				</div>
			</div>
		</main>
	);
}
