import type { Hono } from "hono";
import type { Me } from "../shared/api.ts";
import type { Db } from "./db/client.ts";

export type AppVariables = {
	db: Db;
	user: Me | null;
};

export type AppEnv = { Bindings: Env; Variables: AppVariables };
export type App = Hono<AppEnv>;
