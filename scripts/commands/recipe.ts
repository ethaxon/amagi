import process from "node:process";
import { message, object, text } from "@optique/core";
import { defineCommand } from "@optique/discover/command";
import { runRecipe } from "../lib/repository.ts";

export function recipeCommand(options: {
	path: readonly string[];
	recipe: string;
	description: string;
}) {
	return defineCommand({
		path: options.path,
		parser: object({}),
		metadata: { brief: message`${text(options.description)}` },
		handler() {
			process.exitCode = runRecipe(options.recipe);
		},
	});
}
