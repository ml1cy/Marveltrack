import type { ButtonHTMLAttributes, ReactNode } from "react";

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

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
	return (
		<section className={`rounded-2xl border border-line bg-panel p-4 ${className}`}>
			{children}
		</section>
	);
}

export function Heading({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
	return (
		<header className="mb-4">
			<h1 className="font-display text-3xl tracking-wide uppercase">{children}</h1>
			{sub && <p className="mt-1 text-sm text-muted">{sub}</p>}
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
