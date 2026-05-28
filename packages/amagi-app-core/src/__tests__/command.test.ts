import { firstValueFrom, from, Subject, takeUntil } from "rxjs";
import { toArray } from "rxjs/operators";
import { describe, expect, it } from "vitest";
import {
	type CommandResponse,
	commandResponseData,
	concatCommand,
	dispatchCommandById,
	dispatchLocalCommand,
	dispatchLocalCommand$,
	exhaustCommand,
	type ICommand,
	switchCommand,
} from "../infra/utils/rx/command";

interface TestCommand
	extends ICommand<string, { readonly scope: string; readonly id: string }> {}

function successResponse(
	command: TestCommand,
): CommandResponse<TestCommand, number> {
	return {
		type: "success",
		command,
	};
}

function dataResponse(
	command: TestCommand,
	data: number,
): CommandResponse<TestCommand, number> {
	return {
		type: "data",
		command,
		data,
	};
}

describe("command helpers", () => {
	it("concatCommand emits every data event before success", () => {
		const requests$ = new Subject<TestCommand>();
		const received: CommandResponse<TestCommand, number>[] = [];

		const subscription = requests$
			.pipe(concatCommand((command) => from([command.payload.length, 99])))
			.subscribe((response) => {
				received.push(response);
			});

		requests$.next({
			id: "stream-1",
			payload: "alpha",
			scope: "local",
		});

		expect(received).toEqual([
			{
				type: "data",
				command: {
					id: "stream-1",
					payload: "alpha",
					scope: "local",
				},
				data: 5,
			},
			{
				type: "data",
				command: {
					id: "stream-1",
					payload: "alpha",
					scope: "local",
				},
				data: 99,
			},
			{
				type: "success",
				command: {
					id: "stream-1",
					payload: "alpha",
					scope: "local",
				},
			},
		]);

		subscription.unsubscribe();
	});

	it("switchCommand cancels the previous command when a newer command starts", () => {
		const requests$ = new Subject<TestCommand>();
		const firstExecution$ = new Subject<number>();
		const secondExecution$ = new Subject<number>();
		const received: CommandResponse<TestCommand, number>[] = [];

		const subscription = requests$
			.pipe(
				switchCommand((command) => {
					return command.id === "first" ? firstExecution$ : secondExecution$;
				}),
			)
			.subscribe((response) => {
				received.push(response);
			});

		const firstCommand: TestCommand = {
			id: "first",
			payload: "alpha",
			scope: "local",
		};
		const secondCommand: TestCommand = {
			id: "second",
			payload: "beta",
			scope: "local",
		};

		requests$.next(firstCommand);
		requests$.next(secondCommand);
		secondExecution$.next(7);
		secondExecution$.complete();

		expect(received).toEqual([
			{
				type: "cancel",
				command: firstCommand,
			},
			{
				type: "data",
				command: secondCommand,
				data: 7,
			},
			{
				type: "success",
				command: secondCommand,
			},
		]);

		subscription.unsubscribe();
	});

	it("switchCommand completes after a synchronously finished command when the source completes", () => {
		const requests$ = new Subject<TestCommand>();
		const received: CommandResponse<TestCommand, number>[] = [];
		let completed = false;

		const subscription = requests$
			.pipe(switchCommand((command) => from([command.payload.length])))
			.subscribe({
				next: (response) => {
					received.push(response);
				},
				complete: () => {
					completed = true;
				},
			});

		requests$.next({
			id: "sync-complete",
			payload: "alpha",
			scope: "local",
		});
		requests$.complete();

		expect(received).toEqual([
			{
				type: "data",
				command: {
					id: "sync-complete",
					payload: "alpha",
					scope: "local",
				},
				data: 5,
			},
			{
				type: "success",
				command: {
					id: "sync-complete",
					payload: "alpha",
					scope: "local",
				},
			},
		]);
		expect(completed).toBe(true);

		subscription.unsubscribe();
	});

	it("exhaustCommand rejects a newer command while the previous one is active", () => {
		const requests$ = new Subject<TestCommand>();
		const firstExecution$ = new Subject<number>();
		const received: CommandResponse<TestCommand, number>[] = [];

		const subscription = requests$
			.pipe(
				exhaustCommand((command) => {
					return command.id === "first" ? firstExecution$ : from([99]);
				}),
			)
			.subscribe((response) => {
				received.push(response);
			});

		const firstCommand: TestCommand = {
			id: "first",
			payload: "alpha",
			scope: "local",
		};
		const secondCommand: TestCommand = {
			id: "second",
			payload: "beta",
			scope: "local",
		};

		requests$.next(firstCommand);
		requests$.next(secondCommand);
		firstExecution$.next(7);
		firstExecution$.complete();

		expect(received).toEqual([
			{
				type: "rejected",
				command: secondCommand,
				reason: "Pessimistic lock active.",
			},
			{
				type: "data",
				command: firstCommand,
				data: 7,
			},
			{
				type: "success",
				command: firstCommand,
			},
		]);

		subscription.unsubscribe();
	});

	it("exhaustCommand completes after the active command finishes when the source completes", () => {
		const requests$ = new Subject<TestCommand>();
		const execution$ = new Subject<number>();
		const received: CommandResponse<TestCommand, number>[] = [];
		let completed = false;

		const subscription = requests$
			.pipe(exhaustCommand(() => execution$))
			.subscribe({
				next: (response) => {
					received.push(response);
				},
				complete: () => {
					completed = true;
				},
			});

		requests$.next({
			id: "hold",
			payload: "alpha",
			scope: "local",
		});
		requests$.complete();

		expect(completed).toBe(false);

		execution$.next(5);
		execution$.complete();

		expect(received).toEqual([
			{
				type: "data",
				command: {
					id: "hold",
					payload: "alpha",
					scope: "local",
				},
				data: 5,
			},
			{
				type: "success",
				command: {
					id: "hold",
					payload: "alpha",
					scope: "local",
				},
			},
		]);
		expect(completed).toBe(true);

		subscription.unsubscribe();
	});

	it("dispatchLocalCommand resolves only from the same command object reference after success", async () => {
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
		let resolved = false;
		void promise.then(() => {
			resolved = true;
		});

		responses$.next(
			dataResponse(
				{
					id: "shared-id",
					payload: "alpha",
					scope: "local",
				},
				1,
			),
		);
		responses$.next(dataResponse(dispatchedCommand, 2));
		await Promise.resolve();
		expect(resolved).toBe(false);
		responses$.next(successResponse(dispatchedCommand));

		expect(dispatchedCommand).toEqual({
			id: "shared-id",
			payload: "alpha",
			scope: "local",
		});
		await expect(promise).resolves.toBeUndefined();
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
		});

		expect(received).toEqual([]);
		expect(completed).toBe(true);
		subscription.unsubscribe();
	});

	it("dispatchLocalCommand$ captures matched responses emitted synchronously during dispatch", async () => {
		const requests$ = new Subject<TestCommand>();
		const responses$ = new Subject<CommandResponse<TestCommand, number>>();
		let dispatchedCommand: TestCommand | undefined;

		requests$.subscribe((command) => {
			dispatchedCommand = command;
			responses$.next(dataResponse(command, 42));
			responses$.next(successResponse(command));
		});

		const receivedPromise = firstValueFrom(
			dispatchLocalCommand$({
				requests$,
				responses$,
				payload: "sync",
				createCommandExtra() {
					return {
						id: "sync-id",
						scope: "local",
					};
				},
			}).pipe(toArray()),
		);

		const received = await receivedPromise;

		expect(dispatchedCommand).toBeDefined();
		expect(received).toEqual([
			dataResponse(dispatchedCommand!, 42),
			successResponse(dispatchedCommand!),
		]);
	});

	it("commandResponseData emits data values and completes on success", async () => {
		const responses$ = new Subject<CommandResponse<TestCommand, number>>();
		const command: TestCommand = {
			id: "data-1",
			payload: "delta",
			scope: "local",
		};

		const dataPromise = firstValueFrom(
			responses$.pipe(commandResponseData(), toArray()),
		);

		responses$.next(dataResponse(command, 1));
		responses$.next(dataResponse(command, 2));
		responses$.next(successResponse(command));
		responses$.complete();

		await expect(dataPromise).resolves.toEqual([1, 2]);
	});

	it("commandResponseData turns terminal errors into stream errors", async () => {
		const responses$ = new Subject<CommandResponse<TestCommand, number>>();
		const command: TestCommand = {
			id: "data-2",
			payload: "epsilon",
			scope: "local",
		};
		const error = new Error("boom");

		const dataPromise = firstValueFrom(
			responses$.pipe(commandResponseData(), toArray()),
		);

		responses$.next(dataResponse(command, 1));
		responses$.next({
			type: "error",
			command,
			error,
		});

		await expect(dataPromise).rejects.toBe(error);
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
		let resolved = false;
		void promise.then(() => {
			resolved = true;
		});

		responses$.next(
			dataResponse(
				{
					id: "remote-1",
					payload: "delta",
					scope: "mirror",
				},
				7,
			),
		);
		await Promise.resolve();
		expect(resolved).toBe(false);
		responses$.next(successResponse(command));

		await expect(promise).resolves.toBeUndefined();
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
		});
		responses$.next(successResponse(command));

		await expect(promise).resolves.toBeUndefined();
	});
});
