import workersLint from "@cloudflare/oxlint-config/vite-plus";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

export default defineConfig({
	plugins: [react(), tailwindcss(), cloudflare()],
	fmt: { useTabs: true },
	lint: {
		extends: [workersLint],
		env: workersLint.env,
		ignorePatterns: [
			...(workersLint.ignorePatterns ?? []),
			"migrations/**",
			// Unused since the switch to passwords; delete these files and these lines.
			"src/worker/auth/email.ts",
			"src/client/pages/Verify.tsx",
		],
		overrides: [
			{
				// `import * as entrypoint` lets defineConfig infer the Worker's types.
				files: ["cloudflare.config.ts"],
				rules: { "import/no-namespace": "off" },
			},
			{
				// Drizzle takes the whole schema module.
				files: ["src/worker/db/client.ts"],
				rules: { "import/no-namespace": "off" },
			},
			{
				// React: async event handlers and apostrophes in copy are fine.
				files: ["src/client/**"],
				rules: {
					"typescript/no-misused-promises": ["error", { checksVoidReturn: { attributes: false } }],
					"react/no-unescaped-entities": "off",
				},
			},
			{
				// The fetch wrapper is the typed boundary to our own API.
				files: ["src/client/api.ts"],
				rules: {
					"typescript/no-unsafe-type-assertion": "off",
					"quality/no-unknown-returns": "off",
				},
			},
			{
				// Tests poke at raw query results and fake fetch.
				files: ["test/**"],
				rules: {
					"typescript/no-explicit-any": "off",
					"typescript/no-unsafe-assignment": "off",
					"typescript/no-unsafe-call": "off",
					"typescript/no-unsafe-return": "off",
					"typescript/no-unsafe-member-access": "off",
					"typescript/no-unsafe-argument": "off",
					"typescript/no-unsafe-type-assertion": "off",
					"typescript/no-non-null-assertion": "off",
					"typescript/consistent-type-imports": "off",
					"unicorn/consistent-function-scoping": "off",
					"@nkzw/no-instanceof": "off",
				},
			},
			{
				// Workers Logs captures console output from the Worker.
				files: ["src/worker/**"],
				rules: {
					"no-console": ["error", { allow: ["log", "warn", "error"] }],
				},
			},
		],
	},
});
