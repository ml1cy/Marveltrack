import type { Hono } from "hono";
import type { Me } from "../shared/api.ts";
import type { Db } from "./db/client.ts";

export type AppVariables = {
	db: Db;
	user: Me | null;
	// SHA-256 of the current session cookie (the sessions.id), when signed in.
	sessionId: string | null;
	// Members whose badges a mutation may have changed; checked after the response.
	touched?: Array<number>;
};

export type AppEnv = { Bindings: Env; Variables: AppVariables };
export type App = Hono<AppEnv>;
