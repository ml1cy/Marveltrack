import { useState } from "react";
import type { FormEvent } from "react";
import { Navigate } from "react-router";
import { api } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { Button, ErrorNote, inputClass } from "../components/ui.tsx";

export function Login() {
	const { me } = useAuth();
	const [email, setEmail] = useState("");
	const [sent, setSent] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	if (me) {
		return <Navigate to="/" replace />;
	}

	async function submit(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		setError(null);
		try {
			await api("POST", "/auth/request", { email });
			setSent(true);
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "Something went wrong");
		} finally {
			setBusy(false);
		}
	}

	return (
		<AuthShell>
			{sent ? (
				<div className="space-y-3 text-center">
					<p className="text-4xl" aria-hidden>
						📬
					</p>
					<h2 className="text-lg font-semibold">Check your email</h2>
					<p className="text-sm text-muted">
						If <strong className="text-zinc-200">{email}</strong> belongs to a member, a sign-in
						link is on its way. It expires in 15 minutes.
					</p>
					<Button variant="ghost" onClick={() => setSent(false)}>
						Use a different email
					</Button>
				</div>
			) : (
				<form onSubmit={submit} className="space-y-4">
					<label className="block space-y-1.5">
						<span className="text-sm font-medium">Email</span>
						<input
							type="email"
							required
							autoComplete="email"
							inputMode="email"
							value={email}
							onChange={(e) => setEmail(e.target.value)}
							className={inputClass}
							placeholder="you@example.com"
						/>
					</label>
					<ErrorNote error={error} />
					<Button type="submit" disabled={busy} className="w-full">
						{busy ? "Sending…" : "Email me a sign-in link"}
					</Button>
					<p className="text-center text-xs text-muted">
						Invite only. Ask an admin if you're not in yet.
					</p>
				</form>
			)}
		</AuthShell>
	);
}

export function AuthShell({ children }: { children: React.ReactNode }) {
	return (
		<div className="flex min-h-dvh items-center justify-center bg-[radial-gradient(ellipse_at_top,rgba(229,56,59,0.25),transparent_60%)] p-4">
			<div className="w-full max-w-sm">
				<h1 className="mb-1 text-center font-display text-5xl tracking-wider uppercase">
					<span className="text-hero">Marvel</span> Tracker
				</h1>
				<p className="mb-6 text-center text-sm text-muted">Who's seen what, together.</p>
				<div className="rounded-2xl border border-line bg-panel p-6 shadow-2xl shadow-black/50">
					{children}
				</div>
			</div>
		</div>
	);
}
