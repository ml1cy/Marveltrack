import type { Hono } from "hono";
import type { Me } from "../shared/api.ts";
import type { Db } from "./db/client.ts";

export type AppVariables = {
	db: Db;
	user: Me | null;
	// SHA-256 of the current session cookie (the sessions.id), when signed in.
	sessionId: string | null;
};

export type AppEnv = { Bindings: Env; Variables: AppVariables };
export type App = Hono<AppEnv>;
