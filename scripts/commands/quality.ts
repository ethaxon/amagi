import process from "node:process";
import { choice, message, object, option, optional } from "@optique/core";
import { defineCommand } from "@optique/discover/command";
import { checkDocs } from "../lib/docs.ts";
import { runRecipe } from "../lib/repository.ts";
import { recipeCommand } from "./recipe.ts";

const LintScope = { Rust: "rust", TypeScript: "ts" } as const;
const lintRecipeSuffix = {
	[LintScope.Rust]: "rs",
	[LintScope.TypeScript]: "ts",
} as const;
const lintScopeOption = optional(
	option("--scope", choice(Object.values(LintScope)), {
		description: message`Limit the command to rust or ts. The default covers the workspace.`,
	}),
);

export const qualityCommands = [
	recipeCommand({
		path: ["format"],
		recipe: "fmt",
		description: "Format Rust and Biome-managed workspace files.",
	}),
	defineCommand({
		path: ["fix"],
		parser: object({ scope: lintScopeOption }),
		metadata: { brief: message`Apply the workspace's Clippy and Biome fixes.` },
		handler({ scope }) {
			process.exitCode = runRecipe(
				scope ? `fix-${lintRecipeSuffix[scope]}` : "fix",
			);
		},
	}),
	recipeCommand({
		path: ["check", "format"],
		recipe: "fmt-check",
		description: "Check Rust and Biome formatting.",
	}),
	defineCommand({
		path: ["check", "lint"],
		parser: object({ scope: lintScopeOption }),
		metadata: {
			brief: message`Run Clippy, Biome, and the documentation worktree check.`,
		},
		handler({ scope }) {
			process.exitCode = runRecipe(
				scope ? `lint-${lintRecipeSuffix[scope]}` : "lint",
			);
		},
	}),
	recipeCommand({
		path: ["check", "typecheck"],
		recipe: "typecheck",
		description:
			"Typecheck the workspace TypeScript projects, including the developer CLI.",
	}),
	defineCommand({
		path: ["check", "docs"],
		parser: object({
			worktreeOnly: option("--worktree-only", {
				description: message`Skip the Git index symlink check during editing.`,
			}),
		}),
		metadata: {
			brief: message`Check documentation aliases, language pairs, and local links.`,
		},
		handler({ worktreeOnly }) {
			const { pages, aliases } = checkDocs({ worktreeOnly });
			const scope = worktreeOnly ? "worktree" : "worktree and Git index";
			console.log(
				`Checked ${pages} document pairs and ${aliases} aliases (${scope}).`,
			);
		},
	}),
	recipeCommand({
		path: ["test", "all"],
		recipe: "test",
		description: "Run the regular Rust and TypeScript suites.",
	}),
	recipeCommand({
		path: ["test", "rust"],
		recipe: "test-rs",
		description: "Run the Rust workspace tests with all features.",
	}),
	recipeCommand({
		path: ["test", "ts"],
		recipe: "test-ts",
		description:
			"Run the regular TypeScript tests, including the developer CLI.",
	}),
	recipeCommand({
		path: ["test", "cli"],
		recipe: "test-dev-cli",
		description: "Run the developer CLI tests with Node.",
	}),
	recipeCommand({
		path: ["test", "wxt"],
		recipe: "test-extension-wxt",
		description: "Run the extension's WXT tests.",
	}),
	recipeCommand({
		path: ["test", "e2e", "all"],
		recipe: "test-e2e",
		description: "Run the Dashboard and Chrome MV3 Playwright suites.",
	}),
	recipeCommand({
		path: ["test", "e2e", "dashboard"],
		recipe: "test-e2e-dashboard",
		description: "Run the Dashboard Playwright suite.",
	}),
	recipeCommand({
		path: ["test", "e2e", "extension"],
		recipe: "test-e2e-extension-chrome",
		description: "Build and test the Chrome MV3 extension in Playwright.",
	}),
	recipeCommand({
		path: ["test", "smoke", "extension"],
		recipe: "smoke-extension-chrome",
		description: "Smoke-test the built Chrome MV3 extension.",
	}),
];
