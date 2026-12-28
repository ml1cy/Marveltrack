import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { applyPlatform } from "./platform.ts";
import { startPwa } from "./pwa.ts";
import "./styles.css";

const root = document.getElementById("root");
if (!root) {
	throw new Error("#root missing from index.html");
}
// Before the first render, so nothing is drawn in the wrong platform's style.
applyPlatform();
startPwa();
createRoot(root).render(
	<StrictMode>
		<App />
	</StrictMode>,
);
