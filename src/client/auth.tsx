import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import type { Me } from "../shared/api.ts";
import { api } from "./api.ts";

type AuthState = {
	me: Me | null;
	loading: boolean;
	setMe: (me: Me | null) => void;
	logout: () => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
	const [me, setMe] = useState<Me | null>(null);
	const [loading, setLoading] = useState(true);

	useEffect(() => {
		api<{ user: Me }>("GET", "/me")
			.then((r) => setMe(r.user))
			// 401 means signed out. Don't touch `me` here: a sign-in (login, setup or join) may have
			// completed while this request was in flight.
			.catch((_error: unknown) => undefined)
			.finally(() => setLoading(false));
	}, []);

	const logout = useCallback(async () => {
		await api("POST", "/auth/logout");
		setMe(null);
	}, []);

	return <AuthContext value={{ me, loading, setMe, logout }}>{children}</AuthContext>;
}

export function useAuth(): AuthState {
	const ctx = useContext(AuthContext);
	if (!ctx) {
		throw new Error("useAuth outside AuthProvider");
	}
	return ctx;
}
