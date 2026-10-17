import process from "node:process";
import { message } from "@optique/core";
import { runProgram } from "@optique/discover";
import { apiCommands } from "./commands/api.ts";
import { developmentCommands } from "./commands/development.ts";
import { qualityCommands } from "./commands/quality.ts";
import { workspaceCommands } from "./commands/workspace.ts";

if (import.meta.main) {
	try {
		await runProgram({
			metadata: {
				name: "dev-cli",
				brief: message`Develop, build, and verify the Amagi workspace.`,
			},
			commands: [
				...workspaceCommands,
				...developmentCommands,
				...qualityCommands,
				...apiCommands,
			],
			args: process.argv.length > 2 ? process.argv.slice(2) : ["--help"],
			help: { command: true, option: { names: ["-h", "--help"] } },
			commandList: "top-level",
		});
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	}
}
