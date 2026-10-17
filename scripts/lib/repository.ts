import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

export const repositoryRoot = resolve(import.meta.dirname, "../..");

export function runRecipe(recipe: string): number {
	const result = spawnSync("just", [recipe], {
		cwd: repositoryRoot,
		stdio: "inherit",
	});
	if (result.error)
		throw new Error(`Could not run just ${recipe}: ${result.error.message}`);
	if (result.signal)
		throw new Error(`just ${recipe} terminated by ${result.signal}.`);
	return result.status ?? 1;
}
