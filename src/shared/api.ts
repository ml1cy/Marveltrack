// Request schemas and response types shared by the Worker and the SPA.
import { z } from "zod";

export const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

export const loginRequestSchema = z.object({ email: emailSchema });

export const verifyRequestSchema = z.object({
	token: z.string().min(20).max(200),
});

export const createInviteSchema = z
	.object({
		email: emailSchema,
		// Placeholder profile to claim, e.g. "Lucas 🥬", so imported history carries over.
		userId: z.number().int().positive().optional(),
		displayName: z.string().trim().min(1).max(40).optional(),
		emoji: z.string().trim().min(1).max(16).optional(),
	})
	.refine((v) => v.userId !== undefined || v.displayName !== undefined, {
		message: "Pick a placeholder profile or give the new member a name",
		path: ["displayName"],
	});

export const updateRoleSchema = z.object({ role: z.enum(["admin", "member"]) });

export const importRowUpdateSchema = z.object({
	// Omit action to only change chronoOrder.
	action: z.enum(["confirm", "no_match", "reopen"]).optional(),
	tmdbId: z.number().int().positive().optional(),
	chronoOrder: z.number().int().positive().nullable().optional(),
});

export type Role = "admin" | "member";

export type Me = {
	id: number;
	displayName: string;
	emoji: string;
	avatarUrl: string | null;
	role: Role;
};

export type AdminUser = Me & {
	email: string | null;
	claimed: boolean;
	importCode: string | null;
	pendingInvite: { id: number; email: string; expiresAt: number } | null;
};

export type ImportRowStatus =
	| "pending"
	| "matched"
	| "needs_review"
	| "confirmed"
	| "no_match"
	| "committed";

export type ImportCandidate = {
	id: number;
	name: string;
	date: string | null;
	posterPath: string | null;
	overview: string;
	score: number;
};

export type ImportRow = {
	rowNo: number;
	name: string;
	kind: "movie" | "show" | "one_shot" | "special";
	franchise: string;
	year: number | null;
	upcoming: boolean;
	seenBy: string;
	tmdbType: "movie" | "tv";
	tmdbId: number | null;
	confidence: number | null;
	candidates: Array<ImportCandidate> | null;
	status: ImportRowStatus;
	note: string | null;
	chronoOrder: number | null;
	titleId: number | null;
};

export type ImportSummary = {
	rows: Array<ImportRow>;
	counts: Record<ImportRowStatus, number>;
	tmdbConfigured: boolean;
};

export type BatchResult = { processed: number; remaining: number };
