import process from "node:process";
import { message, object } from "@optique/core";
import { defineCommand } from "@optique/discover/command";
import { setupPlaywright } from "../lib/playwright.ts";
import { recipeCommand } from "./recipe.ts";

export const workspaceCommands = [
	recipeCommand({
		path: ["setup", "workspace"],
		recipe: "setup",
		description:
			"Install the workspace toolchain and dependencies, then check Rust.",
	}),
	defineCommand({
		path: ["setup", "playwright"],
		parser: object({}),
		metadata: {
			brief: message`Install Playwright browsers and host dependencies.`,
		},
		handler() {
			process.exitCode = setupPlaywright();
		},
	}),
	recipeCommand({
		path: ["setup", "distrobox"],
		recipe: "setup-distrobox",
		description:
			"Install Playwright WebKit inside an Ubuntu distrobox on Linux.",
	}),
	recipeCommand({
		path: ["config", "check"],
		recipe: "check-config",
		description:
			"Validate the config loader, example TOML, and checked-in JSON Schema.",
	}),
	recipeCommand({
		path: ["config", "schema"],
		recipe: "config-schema",
		description: "Print JSON Schema generated from the Rust config types.",
	}),
];
