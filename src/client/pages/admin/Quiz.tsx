import { useState } from "react";
import type { FormEvent } from "react";
import type { QuizQuestionAdmin } from "../../../shared/quiz.ts";
import { send } from "../../api.ts";
import { Button, Card, ErrorNote, Pill, Spinner, inputClass } from "../../components/ui.tsx";
import { useApi } from "../../useApi.ts";

type Draft = {
	prompt: string;
	right: string;
	wrong: [string, string, string];
	explanation: string;
	active: boolean;
};

const EMPTY: Draft = { prompt: "", right: "", wrong: ["", "", ""], explanation: "", active: true };

function toDraft(q: QuizQuestionAdmin): Draft {
	const [right = "", a = "", b = "", c = ""] = q.choices;
	return {
		prompt: q.prompt,
		right,
		wrong: [a, b, c],
		explanation: q.explanation ?? "",
		active: q.active,
	};
}

export function QuizAdmin() {
	const loaded = useApi<{ questions: Array<QuizQuestionAdmin> }>("/admin/quiz/questions");
	const questions = loaded.data?.questions ?? null;
	const load = loaded.reload;
	const [editing, setEditing] = useState<number | "new" | null>(null);
	const [draft, setDraft] = useState<Draft>(EMPTY);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	function edit(target: QuizQuestionAdmin | "new") {
		setError(null);
		setEditing(target === "new" ? "new" : target.id);
		setDraft(target === "new" ? EMPTY : toDraft(target));
	}

	async function save(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		setError(null);
		const body = {
			prompt: draft.prompt,
			choices: [draft.right, ...draft.wrong].flatMap((c) => (c.trim() ? [c.trim()] : [])),
			explanation: draft.explanation.trim() || null,
			active: draft.active,
		};
		try {
			if (editing === "new") {
				await send("POST", "/admin/quiz/questions", body);
			} else if (editing !== null) {
				await send("PATCH", `/admin/quiz/questions/${editing}`, body);
			}
			setEditing(null);
			load();
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "Couldn't save");
		} finally {
			setBusy(false);
		}
	}

	async function remove(q: QuizQuestionAdmin) {
		if (!window.confirm(`Delete “${q.prompt}”?`)) {
			return;
		}
		setError(null);
		try {
			await send("DELETE", `/admin/quiz/questions/${q.id}`);
			load();
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "Couldn't delete");
		}
	}

	const form = (
		<form onSubmit={save} className="space-y-3">
			<label className="block space-y-1 text-sm">
				<span className="font-medium">Question</span>
				<textarea
					className={`${inputClass} min-h-20 py-2`}
					value={draft.prompt}
					onChange={(e) => setDraft({ ...draft, prompt: e.target.value })}
					maxLength={300}
					required
				/>
			</label>
			<label className="block space-y-1 text-sm">
				<span className="font-medium">Right answer</span>
				<input
					className={`${inputClass} border-emerald-500/50`}
					value={draft.right}
					onChange={(e) => setDraft({ ...draft, right: e.target.value })}
					maxLength={120}
					required
				/>
			</label>
			<fieldset className="space-y-2 text-sm">
				<legend className="mb-1 font-medium">Wrong answers (1 to 3)</legend>
				{draft.wrong.map((w, i) => (
					<label key={i} className="block">
						<span className="sr-only">Wrong answer {i + 1}</span>
						<input
							className={inputClass}
							value={w}
							placeholder={i === 0 ? "Required" : "Optional"}
							required={i === 0}
							maxLength={120}
							onChange={(e) => {
								const wrong: Draft["wrong"] = [...draft.wrong];
								wrong[i] = e.target.value;
								setDraft({ ...draft, wrong });
							}}
						/>
					</label>
				))}
			</fieldset>
			<label className="block space-y-1 text-sm">
				<span className="font-medium">Shown after the answer (optional)</span>
				<input
					className={inputClass}
					value={draft.explanation}
					onChange={(e) => setDraft({ ...draft, explanation: e.target.value })}
					maxLength={300}
				/>
			</label>
			<label className="flex items-center gap-2 text-sm">
				<input
					type="checkbox"
					className="size-4 accent-[var(--color-hero)]"
					checked={draft.active}
					onChange={(e) => setDraft({ ...draft, active: e.target.checked })}
				/>
				Ask this in games
			</label>
			<div className="flex gap-2">
				<Button type="submit" disabled={busy}>
					{busy ? "Saving…" : "Save question"}
				</Button>
				<Button variant="ghost" onClick={() => setEditing(null)}>
					Cancel
				</Button>
			</div>
		</form>
	);

	return (
		<div className="space-y-4">
			<p className="text-sm text-muted">
				Your own questions for the live quiz, asked when a game includes “Admin questions”. Inside
				jokes welcome. The built-in Marvel lore bank lives in the code.
			</p>
			<ErrorNote error={error ?? loaded.error} />
			{editing === "new" ? (
				<Card>{form}</Card>
			) : (
				<Button onClick={() => edit("new")}>Add a question</Button>
			)}
			{!questions && !loaded.error && <Spinner />}
			{questions && questions.length === 0 && editing !== "new" && (
				<p className="text-sm text-muted">No questions yet.</p>
			)}
			<ul className="space-y-2">
				{questions?.map((q) => (
					<li key={q.id}>
						<Card>
							{editing === q.id ? (
								form
							) : (
								<div className="space-y-2">
									<p className="font-semibold">
										{q.prompt} {!q.active && <Pill>Off</Pill>}
									</p>
									<ul className="flex flex-wrap gap-1 text-sm">
										{q.choices.map((c, i) => (
											<li key={c}>
												<Pill tone={i === 0 ? "green" : "default"}>
													{i === 0 && <span className="sr-only">Right answer: </span>}
													{c}
												</Pill>
											</li>
										))}
									</ul>
									{q.explanation && <p className="text-xs text-muted">{q.explanation}</p>}
									<div className="flex gap-2">
										<Button variant="ghost" onClick={() => edit(q)}>
											Edit
										</Button>
										<Button variant="danger" onClick={() => remove(q)}>
											Delete
										</Button>
									</div>
								</div>
							)}
						</Card>
					</li>
				))}
			</ul>
		</div>
	);
}
