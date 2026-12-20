import type { Provider, Providers } from "../../shared/api.ts";
import { Card } from "./ui.tsx";

const logo = (p: Provider) => (p.logoPath ? `https://image.tmdb.org/t/p/w92${p.logoPath}` : null);

function Row({ label, list }: { label: string; list: Array<Provider> }) {
	if (list.length === 0) {
		return null;
	}
	return (
		<div className="space-y-1.5">
			<h3 className="text-xs font-semibold tracking-wide text-muted uppercase">{label}</h3>
			<ul className="flex flex-wrap gap-2">
				{list.map((p) => {
					const src = logo(p);
					return (
						<li key={p.id} className="flex items-center gap-2 rounded-lg bg-panel-2 py-1 pr-3 pl-1">
							{src ? (
								<img
									src={src}
									alt=""
									width={28}
									height={28}
									loading="lazy"
									className="size-7 rounded-md"
								/>
							) : (
								<span
									className="grid size-7 place-items-center rounded-md bg-line text-xs"
									aria-hidden
								>
									▶
								</span>
							)}
							<span className="text-sm">{p.name}</span>
						</li>
					);
				})}
			</ul>
		</div>
	);
}

/** Where to watch in the US, with the JustWatch credit TMDB's terms ask for. */
export function WhereToWatch({ providers }: { providers: Providers }) {
	const none =
		providers.stream.length +
			providers.free.length +
			providers.rent.length +
			providers.buy.length ===
		0;
	return (
		<Card className="space-y-3">
			<h2 className="text-sm font-semibold tracking-wide text-muted uppercase">
				Where to watch (US)
			</h2>
			{none ? (
				<p className="text-sm text-muted">
					Not streaming, renting or selling anywhere in the US right now.
				</p>
			) : (
				<>
					<Row label="Stream" list={providers.stream} />
					<Row label="Free" list={providers.free} />
					<Row label="Rent" list={providers.rent} />
					<Row label="Buy" list={providers.buy} />
				</>
			)}
			<p className="text-xs text-muted">
				Streaming data from JustWatch
				{providers.link && (
					<>
						{" · "}
						<a
							href={providers.link}
							target="_blank"
							rel="noreferrer"
							className="text-gold underline"
						>
							See all options
						</a>
					</>
				)}
			</p>
		</Card>
	);
}
