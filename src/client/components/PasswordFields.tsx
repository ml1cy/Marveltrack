import { useState } from "react";
import { inputClass } from "./ui.tsx";
import { Field } from "../pages/Login.tsx";

/** New-password + confirm pair. Returns the password once both match and it's long enough. */
export function usePasswordFields(label = "Password") {
	const [password, setPassword] = useState("");
	const [confirm, setConfirm] = useState("");
	const mismatch = confirm.length > 0 && password !== confirm;
	const valid = password.length >= 8 && password === confirm;
	const fields = (
		<>
			<Field label={label} hint="At least 8 characters.">
				<input
					type="password"
					required
					minLength={8}
					maxLength={128}
					autoComplete="new-password"
					value={password}
					onChange={(e) => setPassword(e.target.value)}
					className={inputClass}
				/>
			</Field>
			<Field label="Confirm password" hint={mismatch ? "Passwords don't match." : undefined}>
				<input
					type="password"
					required
					autoComplete="new-password"
					value={confirm}
					onChange={(e) => setConfirm(e.target.value)}
					className={inputClass}
					aria-invalid={mismatch}
				/>
			</Field>
		</>
	);
	return { password, valid, fields };
}

export const USERNAME_HINT = "3–24 characters: letters, numbers, dot, dash or underscore.";
