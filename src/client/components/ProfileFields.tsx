import { useState } from "react";
import type { FormEvent } from "react";
import type { Me, Member } from "../../shared/api.ts";
import { api } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { useApi } from "../useApi.ts";
import { Button, ErrorNote, inputClass } from "./ui.tsx";

// A few to pick from; any emoji from the keyboard works too.
const SUGGESTIONS = [
	"🦸",
	"🦹",
	"🕷️",
	"🛡️",
	"⚡",
	"🔨",
	"🧪",
	"🐜",
	"🦝",
	"🌳",
	"🐺",
	"🦅",
	"🏹",
	"🐈‍⬛",
	"🌙",
	"💀",
];

/** Edit your own display name and emoji. */
export function ProfileFields({
	submitLabel = "Save",
	onSaved,
}: {
	submitLabel?: string;
	onSaved?: () => void;
}) {
	const { me, setMe } = useAuth();
	const { data: crew } = useApi<{ members: Array<Member> }>("/members");
	const taken = new Map(
		(crew?.members ?? []).flatMap((m) =>
			m.id === me?.id ? [] : [[m.emoji, m.displayName] as const],
		),
	);
	const [name, setName] = useState(me?.displayName ?? "");
	const [emoji, setEmoji] = useState(me?.emoji ?? "");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [saved, setSaved] = useState(false);
	if (!me) {
		return null;
	}
	const changed = name.trim() !== me.displayName || emoji.trim() !== me.emoji;

	async function save(e: FormEvent) {
		e.preventDefault();
		if (!changed) {
			onSaved?.();
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const r = await api<{ user: Me }>("PATCH", "/me", {
				displayName: name.trim(),
				emoji: emoji.trim(),
			});
			setMe(r.user);
			setSaved(true);
			onSaved?.();
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "Couldn't save");
		} finally {
			setBusy(false);
		}
	}

	return (
		<form onSubmit={(e) => void save(e)} className="space-y-4">
			<div className="flex items-end gap-3">
				<label className="block w-20 shrink-0 space-y-1 text-sm">
					<span className="font-medium">Emoji</span>
					<input
						value={emoji}
						onChange={(e) => {
							setEmoji(e.target.value);
							setSaved(false);
						}}
						maxLength={16}
						required
						className={`${inputClass} text-center text-2xl`}
					/>
				</label>
				<label className="block flex-1 space-y-1 text-sm">
					<span className="font-medium">Name</span>
					<input
						value={name}
						onChange={(e) => {
							setName(e.target.value);
							setSaved(false);
						}}
						maxLength={40}
						required
						className={inputClass}
					/>
				</label>
			</div>
			<fieldset>
				<legend className="mb-1 text-sm text-muted">Or pick one</legend>
				<div className="flex flex-wrap gap-1">
					{SUGGESTIONS.map((s) => (
						<button
							key={s}
							type="button"
							disabled={taken.has(s)}
							title={taken.has(s) ? `${taken.get(s) ?? ""} uses this one` : undefined}
							aria-pressed={emoji === s}
							onClick={() => {
								setEmoji(s);
								setSaved(false);
							}}
							className={`size-10 rounded-lg text-xl ${emoji === s ? "bg-gold/20 ring-2 ring-gold" : "bg-panel-2 hover:bg-line"} disabled:cursor-not-allowed disabled:opacity-25`}
						>
							{s}
						</button>
					))}
				</div>
			</fieldset>
			<ErrorNote error={error} />
			<div className="flex items-center gap-3">
				<Button type="submit" disabled={busy || !name.trim() || !emoji.trim()}>
					{busy ? "Saving…" : submitLabel}
				</Button>
				{saved && !onSaved && (
					<p role="status" className="text-sm text-emerald-300">
						Saved.
					</p>
				)}
			</div>
		</form>
	);
}
