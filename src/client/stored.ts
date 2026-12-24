import { useState } from "react";

/** A string preference kept in localStorage (e.g. grid or matrix, release or timeline order). */
export function useStored<T extends string>(key: string, initial: T, allowed: ReadonlyArray<T>) {
	const [value, setValue] = useState<T>(() => {
		const stored = localStorage.getItem(key);
		return allowed.find((a) => a === stored) ?? initial;
	});
	const set = (v: T) => {
		localStorage.setItem(key, v);
		setValue(v);
	};
	return [value, set] as const;
}

export type Order = "release" | "chrono";
export const ORDERS: ReadonlyArray<Order> = ["release", "chrono"];
// Shared by the catalog and Home's "Up next".
export const ORDER_KEY = "mt.order";
