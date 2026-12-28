import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Link } from "react-router";
import { ChevronRight } from "./icons.tsx";

type Variant = "primary" | "ghost" | "danger";

const variants: Record<Variant, string> = {
	primary: "bg-hero text-white hover:bg-hero-dark disabled:bg-hero/40",
	ghost: "border border-line bg-panel-2 text-zinc-100 hover:border-zinc-500 disabled:opacity-50",
	danger: "border border-hero-light/50 text-hero-light hover:bg-hero/10 disabled:opacity-50",
};

export function Button({
	variant = "primary",
	className = "",
	...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
	return (
		<button
			type="button"
			className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors disabled:cursor-not-allowed ${variants[variant]} ${className}`}
			{...props}
		/>
	);
}

export function Card({
	children,
	className = "",
	id,
}: {
	children: ReactNode;
	className?: string;
	id?: string;
}) {
	return (
		<section id={id} className={`rounded-2xl border border-line bg-panel p-4 ${className}`}>
			{children}
		</section>
	);
}

export function Heading({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
	return (
		<header className="mb-4">
			<h1 className="font-display text-4xl leading-none tracking-wide uppercase lg:text-5xl">
				{children}
			</h1>
			{sub && <p className="mt-1.5 text-sm text-muted">{sub}</p>}
		</header>
	);
}

export function Spinner({ label = "Loading" }: { label?: string }) {
	return (
		<div role="status" className="flex items-center gap-3 p-6 text-sm text-muted">
			<span className="size-4 animate-spin rounded-full border-2 border-line border-t-hero" />
			{label}…
		</div>
	);
}

export function ErrorNote({ error }: { error: string | null }) {
	if (!error) {
		return null;
	}
	return (
		<p
			role="alert"
			className="rounded-lg border border-hero/40 bg-hero/10 px-3 py-2 text-sm text-red-200"
		>
			{error}
		</p>
	);
}

export function Pill({
	children,
	tone = "default",
}: {
	children: ReactNode;
	tone?: "default" | "gold" | "hero" | "green";
}) {
	const tones = {
		default: "bg-panel-2 text-zinc-300 border-line",
		gold: "bg-gold/10 text-gold border-gold/30",
		hero: "bg-hero/10 text-red-300 border-hero/30",
		green: "bg-emerald-500/10 text-emerald-300 border-emerald-500/30",
	};
	return (
		<span
			className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${tones[tone]}`}
		>
			{children}
		</span>
	);
}

/** Form control styling without a width, for controls that set their own. */
export const fieldClass =
	"min-h-10 rounded-lg border border-line bg-ink px-3 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-gold focus:outline-none";
export const inputClass = `${fieldClass} w-full`;

/** A sentence-case heading over a group of rows or cards. */
export function SectionTitle({
	children,
	id,
	action,
}: {
	children: ReactNode;
	id?: string;
	action?: ReactNode;
}) {
	return (
		<div className="mb-2 flex items-end justify-between gap-3 px-1">
			<h2 id={id} className="text-base font-semibold">
				{children}
			</h2>
			{action}
		</div>
	);
}

/** Rows grouped in one rounded panel, like a settings list (iOS) or a list card (Android). */
export function RowGroup({ children, label }: { children: ReactNode; label?: string }) {
	return (
		<ul
			aria-label={label}
			className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-panel android:rounded-3xl"
		>
			{children}
		</ul>
	);
}

/** An emoji in a tinted tile, for the start of a row. */
export function RowIcon({
	children,
	tone = "panel",
}: {
	children: ReactNode;
	tone?: "panel" | "hero" | "gold";
}) {
	const tones = { panel: "bg-panel-2", hero: "bg-hero/20", gold: "bg-gold/15" };
	return (
		<span
			aria-hidden
			className={`grid size-9 shrink-0 place-items-center rounded-[10px] text-xl leading-none android:rounded-full ${tones[tone]}`}
		>
			{children}
		</span>
	);
}

export const rowClass =
	"flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-panel-2 active:bg-panel-2";

/** A row that opens a page: icon, title, a line of detail, and a chevron. */
export function LinkRow({
	to,
	icon,
	title,
	detail,
	tone,
	badge,
}: {
	to: string;
	icon: ReactNode;
	title: ReactNode;
	detail?: ReactNode;
	tone?: "panel" | "hero" | "gold";
	badge?: ReactNode;
}) {
	return (
		<li>
			<Link to={to} className={rowClass}>
				<RowIcon tone={tone}>{icon}</RowIcon>
				<span className="min-w-0 flex-1">
					<span className="block font-medium">{title}</span>
					{detail && <span className="block truncate text-sm text-muted">{detail}</span>}
				</span>
				{badge}
				<span className="text-zinc-500">
					<ChevronRight />
				</span>
			</Link>
		</li>
	);
}

/**
 * Page tabs (links between sibling pages): a segmented control on iOS and desktop, Material's
 * underlined tabs on Android. Put `tabsClass` on the <nav> and `tabClass` on each NavLink.
 */
export const tabsClass =
	"relative mb-4 flex gap-1 rounded-xl border border-line bg-panel p-1 android:gap-0 android:rounded-none android:border-0 android:border-b android:bg-transparent android:p-0";

export const tabClass = ({ isActive }: { isActive: boolean }) =>
	`flex min-h-9 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg px-2 text-sm font-medium whitespace-nowrap android:min-h-12 android:rounded-none ${isActive ? "bg-panel-2 text-white shadow-sm shadow-black/40 android:bg-transparent android:text-gold android:shadow-[inset_0_-3px_0_var(--color-gold)]" : "text-muted hover:text-white"}`;
