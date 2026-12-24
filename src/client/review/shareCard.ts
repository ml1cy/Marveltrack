// Draws a member's year as a 1080×1350 image (a phone-friendly portrait card) to share in the
// group chat. Text and emoji only: posters come from another origin and would taint the canvas.

import type { YearReview } from "../../shared/api.ts";

const W = 1080;
const H = 1350;
const INK = "#0b0b10";
const RED = "#d02c30";
const GOLD = "#ffb703";
const MAST = 520;
const DISPLAY = '"Bebas Neue", Impact, "Arial Narrow Bold", sans-serif';
const BODY = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

export type ShareLine = { value: string; label: string };

/** The handful of numbers worth bragging about, biggest story first. */
export function shareLines(r: YearReview): Array<ShareLine> {
	const lines: Array<ShareLine> = [];
	if (r.logged > 0) {
		lines.push({
			value: String(r.logged),
			label: r.logged === 1 ? "thing logged" : "things logged",
		});
	}
	if (r.minutes >= 60) {
		lines.push({ value: `${Math.round(r.minutes / 60)} h`, label: "of screen time" });
	}
	if (r.ratings.count > 0) {
		lines.push({
			value: String(r.ratings.count),
			label: r.ratings.count === 1 ? "rating" : "ratings",
		});
	}
	if (r.quiz && r.quiz.wins > 0) {
		lines.push({ value: String(r.quiz.wins), label: r.quiz.wins === 1 ? "quiz win" : "quiz wins" });
	}
	if (r.badges.length > 0) {
		lines.push({
			value: String(r.badges.length),
			label: r.badges.length === 1 ? "badge" : "badges",
		});
	}
	lines.push({ value: `${Math.round(r.totals.percent)}%`, label: "of everything seen" });
	return lines.slice(0, 5);
}

function halftone(
	ctx: CanvasRenderingContext2D,
	color: string,
	x: number,
	y: number,
	w: number,
	h: number,
) {
	ctx.save();
	ctx.fillStyle = color;
	for (let py = y; py < y + h; py += 18) {
		for (let px = x + ((py / 18) % 2) * 9; px < x + w; px += 18) {
			ctx.beginPath();
			ctx.arc(px, py, 3, 0, Math.PI * 2);
			ctx.fill();
		}
	}
	ctx.restore();
}

/** Renders the card. Resolves to a PNG blob. */
export async function drawShareCard(r: YearReview, host: string): Promise<Blob> {
	await document.fonts.load(`120px ${DISPLAY}`).catch(() => []);
	const canvas = document.createElement("canvas");
	canvas.width = W;
	canvas.height = H;
	const ctx = canvas.getContext("2d");
	if (!ctx) {
		throw new Error("This browser can't draw the image");
	}

	ctx.fillStyle = INK;
	ctx.fillRect(0, 0, W, H);
	halftone(ctx, "rgba(255,255,255,0.05)", 0, 0, W, H);

	// The red masthead.
	ctx.fillStyle = RED;
	ctx.fillRect(0, 0, W, MAST);
	halftone(ctx, "rgba(0,0,0,0.18)", 0, 0, W, MAST);
	ctx.fillStyle = INK;
	ctx.fillRect(0, MAST, W, 14);

	ctx.textBaseline = "alphabetic";
	ctx.font = `150px ${BODY}`;
	ctx.fillText(r.member.emoji, 70, 200);
	ctx.fillStyle = "#ffffff";
	ctx.font = `140px ${DISPLAY}`;
	ctx.fillText(`${r.member.displayName}'s`.toUpperCase(), 70, 350, W - 140);
	ctx.font = `110px ${DISPLAY}`;
	ctx.fillStyle = GOLD;
	const yearText = `${r.year}${r.inProgress ? " so far" : ""}`.toUpperCase();
	ctx.fillText(yearText, 70, 470, W - 140);

	// The numbers.
	let y = 650;
	for (const line of shareLines(r)) {
		ctx.fillStyle = GOLD;
		ctx.font = `120px ${DISPLAY}`;
		ctx.fillText(line.value, 70, y);
		const width = ctx.measureText(line.value).width;
		ctx.fillStyle = "#ffffff";
		ctx.font = `600 44px ${BODY}`;
		ctx.fillText(line.label, 70 + width + 28, y - 14, W - 140 - width - 28);
		y += 125;
	}

	const twin = r.twin ? r.members.find((m) => m.id === r.twin?.userId) : undefined;
	ctx.font = `40px ${BODY}`;
	ctx.fillStyle = "#c9c9d6";
	if (twin) {
		ctx.fillText(`Marvel twin: ${twin.displayName} ${twin.emoji}`, 70, H - 120, W - 140);
	}
	ctx.fillStyle = "#8b8b9e";
	ctx.font = `34px ${BODY}`;
	ctx.fillText(host, 70, H - 60, W - 140);

	return new Promise((resolve, reject) => {
		canvas.toBlob((blob) => {
			if (blob) {
				resolve(blob);
			} else {
				reject(new Error("Couldn't make the image"));
			}
		}, "image/png");
	});
}

/** Shares the image where the browser can (phones), otherwise downloads it. */
export async function shareImage(
	blob: Blob,
	filename: string,
	title: string,
): Promise<"shared" | "saved"> {
	const file = new File([blob], filename, { type: "image/png" });
	if (navigator.canShare?.({ files: [file] })) {
		try {
			await navigator.share({ files: [file], title });
			return "shared";
		} catch (error) {
			// Closing the share sheet isn't a failure; anything else falls back to a download.
			if (error instanceof DOMException && error.name === "AbortError") {
				return "shared";
			}
		}
	}
	const url = URL.createObjectURL(blob);
	const a = document.createElement("a");
	a.href = url;
	a.download = filename;
	a.click();
	setTimeout(() => URL.revokeObjectURL(url), 10_000);
	return "saved";
}
