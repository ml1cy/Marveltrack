import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import type { Me, MeResponse, MyGroup } from "../shared/api.ts";
import { api, setCurrentGroup } from "./api.ts";
import { forgetDevice } from "./push.ts";

type AuthState = {
	me: Me | null;
	loading: boolean;
	/** The sign-in check never reached the server (offline), so we don't know who you are. */
	unreachable: boolean;
	/** Your friend groups, in the order you joined them. */
	groups: Array<MyGroup>;
	/** The group pages are about (null when you're in none). */
	group: MyGroup | null;
	setMe: (me: Me | null) => void;
	switchGroup: (id: number) => void;
	/** Reloads your groups (after joining, leaving, creating or renaming one). */
	refreshGroups: (preferId?: number) => Promise<void>;
	logout: () => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
	const [me, setMeState] = useState<Me | null>(null);
	const [loading, setLoading] = useState(true);
	const [unreachable, setUnreachable] = useState(false);
	const [groups, setGroups] = useState<Array<MyGroup>>([]);
	const [groupId, setGroupId] = useState<number | null>(null);

	const apply = useCallback((r: MeResponse) => {
		setMeState(r.user);
		setGroups(r.groups);
		setGroupId(r.group);
		setCurrentGroup(r.group);
	}, []);

	useEffect(() => {
		api<MeResponse>("GET", "/me")
			.then(apply)
			// 401 means signed out. Don't touch `me` here: a sign-in (login, setup or join) may have
			// completed while this request was in flight. No status at all means no network.
			.catch((error: unknown) => {
				if (!(typeof error === "object" && error !== null && "status" in error)) {
					setUnreachable(true);
				}
			})
			.finally(() => setLoading(false));
	}, [apply]);

	const refreshGroups = useCallback(
		async (preferId?: number) => {
			if (preferId !== undefined) {
				setCurrentGroup(preferId);
			}
			apply(await api<MeResponse>("GET", "/me"));
		},
		[apply],
	);

	// Signing in sets only the member; their groups follow.
	const setMe = useCallback(
		(next: Me | null) => {
			setMeState(next);
			if (next === null) {
				setGroups([]);
				setGroupId(null);
			} else {
				void refreshGroups().catch(() => undefined);
			}
		},
		[refreshGroups],
	);

	const switchGroup = useCallback((id: number) => {
		setCurrentGroup(id);
		setGroupId(id);
	}, []);

	const logout = useCallback(async () => {
		// This device stops getting your notifications (the next person here might not be you).
		await forgetDevice();
		await api("POST", "/auth/logout");
		setMe(null);
	}, [setMe]);

	const group = groups.find((g) => g.id === groupId) ?? null;
	return (
		<AuthContext
			value={{
				me,
				loading,
				unreachable,
				groups,
				group,
				setMe,
				switchGroup,
				refreshGroups,
				logout,
			}}
		>
			{children}
		</AuthContext>
	);
}

export function useAuth(): AuthState {
	const ctx = useContext(AuthContext);
	if (!ctx) {
		throw new Error("useAuth outside AuthProvider");
	}
	return ctx;
}
