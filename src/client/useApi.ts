import { useCallback, useEffect, useState } from "react";
import { api } from "./api.ts";

type Loaded<T> = { path: string; data: T | null; error: string | null };

/** GET a path; `reload` refetches without blanking the current data. */
export function useApi<T>(path: string | null) {
	const [state, setState] = useState<Loaded<T> | null>(null);
	const [version, setVersion] = useState(0);

	useEffect(() => {
		if (path === null) {
			return;
		}
		let cancelled = false;
		api<T>("GET", path)
			.then((data) => {
				if (!cancelled) {
					setState({ path, data, error: null });
				}
			})
			.catch((error_: unknown) => {
				if (!cancelled) {
					setState({
						path,
						data: null,
						error: error_ instanceof Error ? error_.message : "Couldn't load this",
					});
				}
			});
		return () => {
			cancelled = true;
		};
	}, [path, version]);

	const reload = useCallback(() => setVersion((v) => v + 1), []);
	// Results for a previous path aren't shown while a new one loads.
	const current = state && state.path === path ? state : null;
	return { data: current?.data ?? null, error: current?.error ?? null, reload };
}
