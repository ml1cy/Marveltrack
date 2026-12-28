// Line icons for the app's chrome (tab bar, sidebar, top bar). Content keeps its emoji; the chrome
// uses quiet outlines so the emoji that matter (members, groups) stand out. 24 px grid,
// currentColor; `filled` is the selected state.
import type { ReactNode } from "react";

function Svg({ children, className = "size-6" }: { children: ReactNode; className?: string }) {
	return (
		<svg
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth={1.8}
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden
			focusable="false"
			className={className}
		>
			{children}
		</svg>
	);
}

type IconProps = { filled?: boolean; className?: string };

export function HomeIcon({ filled, className }: IconProps) {
	return (
		<Svg className={className}>
			<path
				d="M3.5 10.2 12 3.5l8.5 6.7V19a1.5 1.5 0 0 1-1.5 1.5h-4.2v-6h-5.6v6H5A1.5 1.5 0 0 1 3.5 19z"
				fill={filled ? "currentColor" : "none"}
			/>
		</Svg>
	);
}

export function BrowseIcon({ filled, className }: IconProps) {
	return (
		<Svg className={className}>
			<rect
				x="3.5"
				y="3.5"
				width="7"
				height="9.5"
				rx="1.5"
				fill={filled ? "currentColor" : "none"}
			/>
			<rect
				x="13.5"
				y="3.5"
				width="7"
				height="9.5"
				rx="1.5"
				fill={filled ? "currentColor" : "none"}
			/>
			<path d="M3.5 17h17M3.5 20.5h11" />
		</Svg>
	);
}

export function CrewIcon({ filled, className }: IconProps) {
	return (
		<Svg className={className}>
			<circle cx="9" cy="8" r="3.5" fill={filled ? "currentColor" : "none"} />
			<path
				d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"
				fill={filled ? "currentColor" : "none"}
			/>
			<path d="M15.5 4.8a3.3 3.3 0 0 1 0 6.4M18 14.8c2 .8 3.2 2.5 3.5 5.2" />
		</Svg>
	);
}

export function ChatIcon({ filled, className }: IconProps) {
	return (
		<Svg className={className}>
			<path
				d="M4 5.5A2 2 0 0 1 6 3.5h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-7l-4.5 4v-4H6a2 2 0 0 1-2-2z"
				fill={filled ? "currentColor" : "none"}
			/>
		</Svg>
	);
}

export function SearchIcon({ className }: IconProps) {
	return (
		<Svg className={className}>
			<circle cx="11" cy="11" r="6.5" />
			<path d="m16 16 4.5 4.5" />
		</Svg>
	);
}

/** iOS back: a chevron, shown with the page it goes back to. */
export function ChevronLeft({ className = "size-6" }: IconProps) {
	return (
		<Svg className={className}>
			<path d="M15 4.5 7.5 12l7.5 7.5" strokeWidth={2.4} />
		</Svg>
	);
}

/** Android back: an arrow, on its own. */
export function ArrowLeft({ className = "size-6" }: IconProps) {
	return (
		<Svg className={className}>
			<path d="M20 12H4.5M11 5l-7 7 7 7" strokeWidth={2} />
		</Svg>
	);
}

export function ChevronRight({ className = "size-4" }: IconProps) {
	return (
		<Svg className={className}>
			<path d="m9 5 7 7-7 7" strokeWidth={2.2} />
		</Svg>
	);
}

export function ChevronDown({ className = "size-4" }: IconProps) {
	return (
		<Svg className={className}>
			<path d="m6 9 6 6 6-6" strokeWidth={2.2} />
		</Svg>
	);
}
