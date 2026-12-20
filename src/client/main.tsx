import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { startPwa } from "./pwa.ts";
import "./styles.css";

const root = document.getElementById("root");
if (!root) {
	throw new Error("#root missing from index.html");
}
startPwa();
createRoot(root).render(
	<StrictMode>
		<App />
	</StrictMode>,
);
