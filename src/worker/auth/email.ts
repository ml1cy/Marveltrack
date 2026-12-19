// Magic-link delivery through Cloudflare Email Service.
// In development the link is logged and kept in `devOutbox` (used by tests) instead of sent.

export type OutgoingLink = { to: string; kind: "login" | "invite"; link: string };

export const devOutbox: Array<OutgoingLink> = [];

export async function sendLinkEmail(env: Env, msg: OutgoingLink): Promise<boolean> {
	const isInvite = msg.kind === "invite";
	const subject = isInvite
		? "You're invited to Marvel Tracker"
		: "Your Marvel Tracker sign-in link";
	const intro = isInvite
		? "You've been invited to the group's Marvel Tracker. This link works once and expires in 7 days."
		: "Tap the link to sign in. It works once and expires in 15 minutes.";

	if (env.APP_ENV !== "production") {
		devOutbox.push(msg);
		// Development only: never runs in production, so no links or addresses reach production logs.
		console.log(`[dev] ${msg.kind} link: ${msg.link}`);
		return true;
	}

	try {
		await env.EMAIL.send({
			from: parseFrom(env.EMAIL_FROM),
			to: msg.to,
			subject,
			text: `${intro}\n\n${msg.link}\n\nIf you didn't ask for this, ignore this email.`,
			html: `<p>${intro}</p><p><a href="${escapeHtml(msg.link)}">${isInvite ? "Accept invite" : "Sign in"}</a></p><p style="color:#888">If you didn't ask for this, ignore this email.</p>`,
		});
		return true;
	} catch (error) {
		// No PII: log the failure category only.
		console.error("email send failed", error instanceof Error ? error.name : "unknown");
		return false;
	}
}

function parseFrom(value: string): string | { name: string; email: string } {
	const m = /^(.*)<([^>]+)>\s*$/.exec(value);
	return m?.[1] && m[2] ? { name: m[1].trim(), email: m[2].trim() } : value;
}

function escapeHtml(s: string): string {
	return s.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}
