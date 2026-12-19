// Request schemas and response types shared by the Worker and the SPA.
import { z } from "zod";

export const usernameSchema = z
	.string()
	.trim()
	.toLowerCase()
	.regex(
		/^[a-z0-9][a-z0-9_.-]{2,23}$/,
		"3–24 characters: letters, numbers, dot, dash or underscore",
	);

export const passwordSchema = z
	.string()
	.min(8, "At least 8 characters")
	.max(128, "At most 128 characters");

export const loginRequestSchema = z.object({
	username: z.string().trim().toLowerCase().min(1).max(24),
	password: z.string().min(1).max(128),
});

const tokenSchema = z.string().min(20).max(200);

export const invitePreviewSchema = z.object({ token: tokenSchema });

export const acceptInviteSchema = z.object({
	token: tokenSchema,
	// Required for new accounts; ignored for password resets (the username stays).
	username: usernameSchema.optional(),
	password: passwordSchema,
});

export const setupSchema = z.object({
	code: z.string().min(1).max(200),
	username: usernameSchema,
	password: passwordSchema,
});

export const changePasswordSchema = z.object({
	currentPassword: z.string().min(1).max(128),
	newPassword: passwordSchema,
});

export const createInviteSchema = z
	.object({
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
	username: string | null;
	displayName: string;
	emoji: string;
	avatarUrl: string | null;
	role: Role;
};

export type AdminUser = Me & {
	claimed: boolean;
	importCode: string | null;
	pendingInvite: { id: number; kind: "invite" | "reset"; expiresAt: number } | null;
};

export type NewMemberInvite = {
	id: number;
	displayName: string | null;
	emoji: string | null;
	expiresAt: number;
};

export type InvitePreview = {
	kind: "invite" | "reset";
	displayName: string;
	emoji: string;
	// Set for password resets.
	username: string | null;
};

export type CreatedLink = { id: number; link: string; expiresAt: number };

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
