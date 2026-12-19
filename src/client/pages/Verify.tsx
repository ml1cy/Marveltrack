import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { Me } from "../../shared/api.ts";
import { api } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { Spinner } from "../components/ui.tsx";
import { AuthShell } from "./Login.tsx";

/**
 * The emailed link lands here; the page then POSTs the token. Link scanners that only
 * fetch the URL (and don't run scripts) therefore can't burn the single-use token.
 */
export function Verify() {
	const [params] = useSearchParams();
	const navigate = useNavigate();
	const { setMe } = useAuth();
	const token = params.get("token");
	const [failure, setFailure] = useState<string | null>(null);
	const error = token ? failure : "This link is missing its token.";
	const started = useRef(false);

	useEffect(() => {
		if (started.current || !token) {
			return;
		}
		started.current = true;
		api<{ user: Me }>("POST", "/auth/verify", { token })
			.then((r) => {
				setMe(r.user);
				// Drop the token from history.
				void navigate("/", { replace: true });
			})
			.catch((error_: unknown) =>
				setFailure(error_ instanceof Error ? error_.message : "Sign-in failed"),
			);
	}, [token, navigate, setMe]);

	return (
		<AuthShell>
			{error ? (
				<div className="space-y-3 text-center">
					<p className="text-4xl" aria-hidden>
						🫠
					</p>
					<p className="text-sm text-red-200">{error}</p>
					<Link to="/login" className="inline-block text-sm font-semibold text-gold underline">
						Get a new sign-in link
					</Link>
				</div>
			) : (
				<Spinner label="Signing you in" />
			)}
		</AuthShell>
	);
}
