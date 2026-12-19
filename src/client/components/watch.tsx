import type { ReactNode } from "react";
import { Link } from "react-router";
import type { Kind, Member } from "../../shared/api.ts";
import { tmdbImage } from "../api.ts";

export const KIND_LABEL: Record<Kind, string> = {
	movie: "Movie",
	show: "Series",
	one_shot: "One-Shot",
	special: "Special",
};

export const profilePath = (m: Pick<Member, "id" | "username">) => `/u/${m.username ?? m.id}`;

export function formatHours(minutes: number): string {
	const hours = minutes / 60;
	return hours >= 100 ? `${Math.round(hours).toLocaleString()} h` : `${hours.toFixed(1)} h`;
}

export function formatRuntime(minutes: number | null): string | null {
	if (!minutes) {
		return null;
	}
	const h = Math.floor(minutes / 60);
	const m = minutes % 60;
	return h ? `${h}h ${m}m` : `${m}m`;
}

export const year = (date: string | null) => date?.slice(0, 4) ?? null;

export function formatDate(date: string): string {
	return new Date(`${date}T12:00:00`).toLocaleDateString(undefined, {
		year: "numeric",
		month: "short",
		day: "numeric",
	});
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Today's date in the viewer's time zone, as YYYY-MM-DD. */
export function localToday(): string {
	const d = new Date();
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function Poster({
	path,
	name,
	size = "w185",
	className = "",
}: {
	path: string | null;
	name: string;
	size?: "w92" | "w185" | "w342";
	className?: string;
}) {
	const src = tmdbImage(path, size);
	return (
		<div
			className={`relative aspect-[2/3] overflow-hidden rounded-lg bg-gradient-to-br from-panel-2 to-hero/30 ${className}`}
		>
			{src ? (
				<img src={src} alt="" loading="lazy" className="size-full object-cover" />
			) : (
				<span className="absolute inset-0 flex items-center justify-center p-2 text-center font-display text-lg leading-tight tracking-wide text-zinc-200 uppercase">
					{name}
				</span>
			)}
		</div>
	);
}

export function ProgressRing({
	percent,
	size = 96,
	children,
}: {
	percent: number;
	size?: number;
	children?: ReactNode;
}) {
	const stroke = size / 10;
	const r = (size - stroke) / 2;
	const c = 2 * Math.PI * r;
	return (
		<div className="relative shrink-0" style={{ width: size, height: size }}>
			<svg width={size} height={size} className="-rotate-90" aria-hidden>
				<circle
					cx={size / 2}
					cy={size / 2}
					r={r}
					fill="none"
					strokeWidth={stroke}
					className="stroke-panel-2"
				/>
				<circle
					cx={size / 2}
					cy={size / 2}
					r={r}
					fill="none"
					strokeWidth={stroke}
					strokeLinecap="round"
					strokeDasharray={c}
					strokeDashoffset={c * (1 - Math.min(percent, 100) / 100)}
					className="stroke-hero transition-[stroke-dashoffset] duration-700"
				/>
			</svg>
			<div className="absolute inset-0 flex flex-col items-center justify-center text-center">
				{children ?? <span className="font-display text-2xl">{Math.round(percent)}%</span>}
			</div>
		</div>
	);
}

/** A member's emoji, linking to their profile. */
export function MemberEmoji({
	member,
	className = "",
	badge,
}: {
	member: Member;
	className?: string;
	badge?: string | null;
}) {
	return (
		<Link
			to={profilePath(member)}
			title={member.displayName}
			className={`relative inline-flex items-center justify-center ${className}`}
		>
			<span aria-hidden>{member.emoji}</span>
			<span className="sr-only">{member.displayName}</span>
			{badge && (
				<span className="absolute -right-1.5 -bottom-1 rounded-full bg-gold px-1 text-[10px] leading-4 font-bold text-ink">
					{badge}
				</span>
			)}
		</Link>
	);
}

export function Segmented<T extends string>({
	label,
	value,
	options,
	onChange,
}: {
	label: string;
	value: T;
	options: Array<{ value: T; label: string }>;
	onChange: (v: T) => void;
}) {
	return (
		<div
			role="radiogroup"
			aria-label={label}
			className="inline-flex rounded-lg border border-line bg-panel p-0.5"
		>
			{options.map((o) => (
				<button
					key={o.value}
					type="button"
					role="radio"
					aria-checked={value === o.value}
					onClick={() => onChange(o.value)}
					className={`min-h-9 rounded-md px-3 text-sm font-medium ${value === o.value ? "bg-panel-2 text-white" : "text-muted hover:text-white"}`}
				>
					{o.label}
				</button>
			))}
		</div>
	);
}
