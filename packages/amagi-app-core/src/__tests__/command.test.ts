import { Subject, takeUntil } from "rxjs";
import { describe, expect, it } from "vitest";
import {
	type CommandResponse,
	dispatchCommandById,
	dispatchLocalCommand,
	dispatchLocalCommand$,
	type ICommand,
} from "../infra/utils/rx/command";

interface TestCommand
	extends ICommand<string, { readonly scope: string; readonly id: string }> {}

function successResponse(
	command: TestCommand,
	result: number,
): CommandResponse<TestCommand, number> {
	return {
		type: "success",
		command,
		result,
	};
}

describe("command helpers", () => {
	it("dispatchLocalCommand resolves only from the same command object reference", async () => {
		const requests$ = new Subject<TestCommand>();
		const responses$ = new Subject<CommandResponse<TestCommand, number>>();
		const dispatchedCommandPromise = new Promise<TestCommand>((resolve) => {
			requests$.subscribe((command) => {
				resolve(command);
			});
		});

		const promise = dispatchLocalCommand({
			requests$,
			responses$,
			payload: "alpha",
			createCommandExtra() {
				return {
					id: "shared-id",
					scope: "local",
				};
			},
		});

		const dispatchedCommand = await dispatchedCommandPromise;

		responses$.next(
			successResponse(
				{
					id: "shared-id",
					payload: "alpha",
					scope: "local",
				},
				1,
			),
		);
		responses$.next(successResponse(dispatchedCommand, 2));

		expect(dispatchedCommand).toEqual({
			id: "shared-id",
			payload: "alpha",
			scope: "local",
		});
		await expect(promise).resolves.toBe(2);
	});

	it("dispatchLocalCommand rejects error responses", async () => {
		const requests$ = new Subject<TestCommand>();
		const responses$ = new Subject<CommandResponse<TestCommand, number>>();
		const dispatchedCommandPromise = new Promise<TestCommand>((resolve) => {
			requests$.subscribe((command) => {
				resolve(command);
			});
		});
		const promise = dispatchLocalCommand({
			requests$,
			responses$,
			payload: "beta",
			createCommandExtra() {
				return {
					id: "beta-id",
					scope: "local",
				};
			},
		});

		const error = new Error("boom");
		const dispatchedCommand = await dispatchedCommandPromise;
		responses$.next({
			type: "error",
			command: dispatchedCommand,
			error,
		});

		await expect(promise).rejects.toBe(error);
	});

	it("dispatchLocalCommand$ lets the caller stop listening without synthesizing a termination result", async () => {
		const requests$ = new Subject<TestCommand>();
		const responses$ = new Subject<CommandResponse<TestCommand, number>>();
		const stop$ = new Subject<void>();
		const received: CommandResponse<TestCommand, number>[] = [];
		let completed = false;

		const subscription = dispatchLocalCommand$({
			requests$,
			responses$,
			payload: "gamma",
			createCommandExtra() {
				return {
					id: "gamma-id",
					scope: "local",
				};
			},
		})
			.pipe(takeUntil(stop$))
			.subscribe({
				next: (response) => {
					received.push(response);
				},
				complete: () => {
					completed = true;
				},
			});

		stop$.next();
		responses$.next({
			type: "success",
			command: {
				id: "gamma-id",
				payload: "gamma",
				scope: "local",
			},
			result: 3,
		});

		expect(received).toEqual([]);
		expect(completed).toBe(true);
		subscription.unsubscribe();
	});

	it("dispatchCommandById resolves using ids selected from the command even when the response command is a different object", async () => {
		const requests$ = new Subject<TestCommand>();
		const responses$ = new Subject<CommandResponse<TestCommand, number>>();
		const command: TestCommand = {
			id: "remote-1",
			payload: "delta",
			scope: "remote",
		};
		const dispatchedCommandPromise = new Promise<TestCommand>((resolve) => {
			requests$.subscribe((request) => {
				resolve(request);
			});
		});

		const promise = dispatchCommandById({
			requests$,
			responses$,
			command,
			selectCommandId: (entry) => entry.id,
		});

		await dispatchedCommandPromise;

		responses$.next(
			successResponse(
				{
					id: "remote-1",
					payload: "delta",
					scope: "mirror",
				},
				7,
			),
		);

		await expect(promise).resolves.toBe(7);
	});

	it("dispatchCommandById rejects rejected responses using the selected command id", async () => {
		const requests$ = new Subject<TestCommand>();
		const responses$ = new Subject<CommandResponse<TestCommand, number>>();
		const command: TestCommand = {
			id: "remote-2",
			payload: "epsilon",
			scope: "remote",
		};

		const promise = dispatchCommandById({
			requests$,
			responses$,
			command,
			selectCommandId: (entry) => entry.id,
		});

		responses$.next({
			type: "rejected",
			command: {
				id: "remote-2",
				payload: "epsilon",
				scope: "remote-copy",
			},
			reason: "busy",
		});

		await expect(promise).rejects.toThrow(
			"Command was rejected before execution: busy",
		);
	});

	it("dispatchCommandById ignores responses whose selected id does not match the dispatched command", async () => {
		const requests$ = new Subject<TestCommand>();
		const responses$ = new Subject<CommandResponse<TestCommand, number>>();
		const command: TestCommand = {
			id: "remote-3",
			payload: "zeta",
			scope: "remote",
		};
		const dispatchedCommandPromise = new Promise<TestCommand>((resolve) => {
			requests$.subscribe((request) => {
				resolve(request);
			});
		});

		const promise = dispatchCommandById({
			requests$,
			responses$,
			command,
			selectCommandId: (entry) => entry.id,
		});

		await dispatchedCommandPromise;

		responses$.next({
			type: "success",
			command: {
				id: "different-id",
				payload: "zeta",
				scope: "remote-copy",
			},
			result: 11,
		});
		responses$.next(successResponse(command, 13));

		await expect(promise).resolves.toBe(13);
	});
});
