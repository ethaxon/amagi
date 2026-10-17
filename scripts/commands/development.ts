import process from "node:process";
import { confirm } from "@inquirer/prompts";
import {
	choice,
	message,
	negatableFlag,
	object,
	option,
	optional,
	withDefault,
} from "@optique/core";
import { defineCommand } from "@optique/discover/command";
import { runRecipe } from "../lib/repository.ts";
import { recipeCommand } from "./recipe.ts";

const Browser = {
	Chrome: "chrome",
	Firefox: "firefox",
	Safari: "safari",
} as const;

const browserOption = optional(
	option("--browser", choice(Object.values(Browser)), {
		description: message`Select chrome, firefox, or safari.`,
	}),
);

export const developmentCommands = [
	recipeCommand({
		path: ["dev", "session"],
		recipe: "dev",
		description:
			"Start PostgreSQL, Dex, API, Dashboard, and Chrome WXT in Zellij.",
	}),
	recipeCommand({
		path: ["dev", "api"],
		recipe: "dev-api",
		description: "Run the local API with Rust file watching.",
	}),
	recipeCommand({
		path: ["dev", "dashboard"],
		recipe: "dev-dashboard",
		description: "Start the Dashboard dev server.",
	}),
	defineCommand({
		path: ["dev", "extension"],
		parser: object({ browser: browserOption }),
		metadata: { brief: message`Start WXT for Chrome by default.` },
		handler({ browser = Browser.Chrome }) {
			process.exitCode = runRecipe(`dev-extension-${browser}`);
		},
	}),
	recipeCommand({
		path: ["deps", "up"],
		recipe: "dev-deps",
		description: "Run local PostgreSQL and Dex in the foreground.",
	}),
	recipeCommand({
		path: ["deps", "start"],
		recipe: "dev-deps-start",
		description: "Start local PostgreSQL and Dex in the background.",
	}),
	recipeCommand({
		path: ["deps", "stop"],
		recipe: "dev-deps-stop",
		description: "Stop local PostgreSQL and Dex and keep their data.",
	}),
	recipeCommand({
		path: ["deps", "status"],
		recipe: "dev-deps-status",
		description: "Show the Compose status of the local dependencies.",
	}),
	recipeCommand({
		path: ["deps", "logs"],
		recipe: "dev-deps-logs",
		description: "Show recent PostgreSQL and Dex logs.",
	}),
	defineCommand({
		path: ["deps", "reset"],
		parser: object({
			yes: option("--yes", {
				description: message`Confirm removal of local data.`,
			}),
			interactive: withDefault(
				negatableFlag(
					{ positive: "--interactive", negative: "--no-interactive" },
					{
						description: message`Allow a confirmation prompt in a terminal. Default is unattended.`,
					},
				),
				false,
			),
		}),
		metadata: {
			brief: message`Remove the local dependencies and their Compose volumes.`,
		},
		async handler({ yes, interactive }) {
			if (!yes) {
				if (!interactive || !process.stdin.isTTY || !process.stdout.isTTY)
					throw new Error(
						"Supply --yes to remove local Compose volumes, or use --interactive in a terminal.",
					);

				const approved = await confirm({
					message: "Remove local PostgreSQL data and stop PostgreSQL and Dex?",
					default: false,
				});
				if (!approved) {
					console.log("Reset cancelled.");
					return;
				}
			}
			process.exitCode = runRecipe("dev-deps-clean");
		},
	}),
	recipeCommand({
		path: ["build", "all"],
		recipe: "build",
		description: "Build the API, Dashboard, and Chrome and Firefox extensions.",
	}),
	recipeCommand({
		path: ["build", "api"],
		recipe: "build-api",
		description: "Build the API server.",
	}),
	recipeCommand({
		path: ["build", "dashboard"],
		recipe: "build-dashboard",
		description: "Build the Dashboard for production.",
	}),
	defineCommand({
		path: ["build", "extension"],
		parser: object({ browser: browserOption }),
		metadata: {
			brief: message`Build the extension for Chrome and Firefox by default.`,
		},
		handler({ browser }) {
			process.exitCode = runRecipe(
				browser ? `build-extension-${browser}` : "build-extension",
			);
		},
	}),
	defineCommand({
		path: ["test", "manifest"],
		parser: object({ browser: browserOption }),
		metadata: {
			brief: message`Check a built extension manifest. Default is Chrome.`,
		},
		handler({ browser = Browser.Chrome }) {
			process.exitCode = runRecipe(`smoke-extension-manifest-${browser}`);
		},
	}),
];
