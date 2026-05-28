/** biome-ignore-all lint/complexity/noBannedTypes: false negative */
import {
	firstValueFrom,
	from,
	Observable,
	type ObservableInput,
	type Observer,
	type OperatorFunction,
	type Subscription,
} from "rxjs";
import { concatAll, filter, map, takeWhile } from "rxjs/operators";

export type ICommand<Payload = unknown, Extra extends {} = {}> = Extra & {
	readonly payload: Payload;
};

export type CommandDataResponse<TCmd extends ICommand, TData = unknown> = {
	readonly type: "data";
	readonly command: TCmd;
	readonly data: TData;
};

export type CommandSuccessResponse<TCmd extends ICommand> = {
	readonly type: "success";
	readonly command: TCmd;
};

export type CommandErrorResponse<TCmd extends ICommand> = {
	readonly type: "error";
	readonly command: TCmd;
	readonly error: unknown;
};

export type CommandCancelResponse<TCmd extends ICommand> = {
	readonly type: "cancel";
	readonly command: TCmd;
};

export type CommandRejectedResponse<TCmd extends ICommand> = {
	readonly type: "rejected";
	readonly command: TCmd;
	readonly reason: string;
};

export type CommandTerminalResponse<TCmd extends ICommand> =
	| CommandSuccessResponse<TCmd>
	| CommandErrorResponse<TCmd>
	| CommandCancelResponse<TCmd>
	| CommandRejectedResponse<TCmd>;

export type CommandResponse<TCmd extends ICommand, TData = unknown> =
	| CommandDataResponse<TCmd, TData>
	| CommandTerminalResponse<TCmd>;

export interface DispatchCommandBaseOptions<
	TCmd extends ICommand,
	TData = unknown,
> {
	readonly requests$: Pick<Observer<TCmd>, "next">;
	readonly responses$: Observable<CommandResponse<TCmd, TData>>;
}

export interface DispatchLocalCommandOptions<
	TPayload,
	TCommandExtra extends {} = {},
	TData = unknown,
	TCmd extends ICommand<TPayload, TCommandExtra> = ICommand<
		TPayload,
		TCommandExtra
	>,
> extends DispatchCommandBaseOptions<TCmd, TData> {
	readonly payload: TPayload;
	readonly createCommandExtra?: (payload: TPayload) => TCommandExtra;
}

export interface DispatchCommandByIdOptions<
	TCmd extends ICommand,
	TId,
	TData = unknown,
> extends DispatchCommandBaseOptions<TCmd, TData> {
	readonly command: TCmd;
	readonly selectCommandId: (command: TCmd) => TId;
	readonly areIdsEqual?: (left: TId, right: TId) => boolean;
}

function createCommandCancellationError<TCmd extends ICommand>(
	command: TCmd,
): Error {
	return Object.assign(new Error("Command was cancelled before completion"), {
		command,
	});
}

function createCommandRejectedError<TCmd extends ICommand>(
	command: TCmd,
	reason: string,
): Error {
	return Object.assign(
		new Error(`Command was rejected before execution: ${reason}`),
		{
			command,
			reason,
		},
	);
}

export function isCommandDataResponse<TCmd extends ICommand, TData>(
	response: CommandResponse<TCmd, TData>,
): response is CommandDataResponse<TCmd, TData> {
	return response.type === "data";
}

export function isCommandTerminalResponse<TCmd extends ICommand, TData>(
	response: CommandResponse<TCmd, TData>,
): response is CommandTerminalResponse<TCmd> {
	return response.type !== "data";
}

function dispatchCommand<TCmd extends ICommand, TData>(
	dispatch: () => void,
	matches: (response: CommandResponse<TCmd, TData>) => boolean,
): OperatorFunction<
	CommandResponse<TCmd, TData>,
	CommandResponse<TCmd, TData>
> {
	return (source$) =>
		new Observable<CommandResponse<TCmd, TData>>((subscriber) => {
			const subscription = source$
				.pipe(filter(matches), takeWhile(isCommandDataResponse, true))
				.subscribe(subscriber);

			if (subscription.closed) {
				return subscription;
			}

			try {
				dispatch();
			} catch (error) {
				if (!subscription.closed) {
					subscriber.error(error);
				}
			}

			return subscription;
		});
}

export function unwrapCommandTerminalResponse<TCmd extends ICommand>(
	response: CommandTerminalResponse<TCmd>,
): void {
	switch (response.type) {
		case "success":
			return;
		case "error":
			throw response.error;
		case "cancel":
			throw createCommandCancellationError(response.command);
		case "rejected":
			throw createCommandRejectedError(response.command, response.reason);
	}
}

export function commandResponseData<
	TCmd extends ICommand,
	TData,
>(): OperatorFunction<CommandResponse<TCmd, TData>, TData> {
	return (source$) =>
		source$.pipe(
			filter((response): response is CommandDataResponse<TCmd, TData> => {
				if (isCommandDataResponse(response)) {
					return true;
				}

				unwrapCommandTerminalResponse(response);
				return false;
			}),
			map((response) => response.data),
		);
}

export function dispatchLocalCommand$<
	TPayload,
	TCommandExtra extends {} = {},
	TData = unknown,
	TCmd extends ICommand<TPayload, TCommandExtra> = ICommand<
		TPayload,
		TCommandExtra
	>,
>(
	options: DispatchLocalCommandOptions<TPayload, TCommandExtra, TData, TCmd>,
): Observable<CommandResponse<TCmd, TData>> {
	const command = {
		payload: options.payload,
		...(options.createCommandExtra?.(options.payload) ?? {}),
	} as TCmd;

	return options.responses$.pipe(
		dispatchCommand(
			() => {
				options.requests$.next(command);
			},
			(response) => response.command === command,
		),
	);
}

export function dispatchCommandById$<
	TCmd extends ICommand,
	TId,
	TData = unknown,
>(
	options: DispatchCommandByIdOptions<TCmd, TId, TData>,
): Observable<CommandResponse<TCmd, TData>> {
	const areIdsEqual = options.areIdsEqual ?? Object.is;
	const commandId = options.selectCommandId(options.command);

	return options.responses$.pipe(
		dispatchCommand(
			() => {
				options.requests$.next(options.command);
			},
			(response) =>
				areIdsEqual(options.selectCommandId(response.command), commandId),
		),
	);
}

export function dispatchLocalCommand<
	TPayload,
	TCommandExtra extends {} = {},
	TData = unknown,
	TCmd extends ICommand<TPayload, TCommandExtra> = ICommand<
		TPayload,
		TCommandExtra
	>,
>(
	options: DispatchLocalCommandOptions<TPayload, TCommandExtra, TData, TCmd>,
): Promise<void> {
	return firstValueFrom(
		dispatchLocalCommand$(options).pipe(
			filter(isCommandTerminalResponse),
			map((response) => unwrapCommandTerminalResponse(response)),
		),
	);
}

export function dispatchCommandById<
	TCmd extends ICommand,
	TId,
	TData = unknown,
>(options: DispatchCommandByIdOptions<TCmd, TId, TData>): Promise<void> {
	return firstValueFrom(
		dispatchCommandById$(options).pipe(
			filter(isCommandTerminalResponse),
			map((response) => unwrapCommandTerminalResponse(response)),
		),
	);
}

function createCommandExecution$<
	TCmd extends ICommand,
	TData = unknown,
>(options: {
	readonly command: TCmd;
	readonly execute: (command: TCmd) => ObservableInput<TData>;
	readonly onStateEnd?: (command: TCmd) => void;
}): Observable<CommandResponse<TCmd, TData>> {
	return new Observable<CommandResponse<TCmd, TData>>((subscriber) => {
		let didEmitTerminal = false;

		const emitTerminal = (response: CommandTerminalResponse<TCmd>) => {
			if (didEmitTerminal) {
				return;
			}

			didEmitTerminal = true;
			subscriber.next(response);
			subscriber.complete();
		};

		const subscription = from(options.execute(options.command)).subscribe({
			next: (data) => {
				subscriber.next({ type: "data", command: options.command, data });
			},
			error: (error) => {
				emitTerminal({ type: "error", command: options.command, error });
			},
			complete: () => {
				emitTerminal({ type: "success", command: options.command });
			},
		});

		return () => {
			const wasTerminalEmitted = didEmitTerminal;
			subscription.unsubscribe();
			options.onStateEnd?.(options.command);

			if (!wasTerminalEmitted) {
				subscriber.next({ type: "cancel", command: options.command });
			}
		};
	});
}

export function switchCommand<TCmd extends ICommand, TData = unknown>(
	execute: (command: TCmd) => ObservableInput<TData>,
): OperatorFunction<TCmd, CommandResponse<TCmd, TData>> {
	return (source$) =>
		new Observable<CommandResponse<TCmd, TData>>((destination) => {
			let innerSubscription: Subscription | null = null;
			let currentCommand: TCmd | null = null;
			let isComplete = false;

			const checkComplete = () => {
				if (isComplete && !innerSubscription) {
					destination.complete();
				}
			};

			const sourceSubscription = source$.subscribe({
				next: (command) => {
					const cancelledCommand = currentCommand;

					innerSubscription?.unsubscribe();
					innerSubscription = null;
					currentCommand = null;

					if (cancelledCommand) {
						destination.next({
							type: "cancel",
							command: cancelledCommand,
						});
					}

					currentCommand = command;
					let didCompleteSynchronously = false;
					const nextInnerSubscription = createCommandExecution$({
						command,
						execute,
					}).subscribe({
						next: (response) => {
							destination.next(response);
						},
						error: (error) => {
							destination.error(error);
						},
						complete: () => {
							didCompleteSynchronously = true;
							innerSubscription = null;
							currentCommand = null;
							checkComplete();
						},
					});

					if (!didCompleteSynchronously) {
						innerSubscription = nextInnerSubscription;
					}
				},
				error: (error) => {
					destination.error(error);
				},
				complete: () => {
					isComplete = true;
					checkComplete();
				},
			});

			return () => {
				sourceSubscription.unsubscribe();
				innerSubscription?.unsubscribe();
			};
		});
}

export function concatCommand<TCmd extends ICommand, TData = unknown>(
	execute: (command: TCmd) => ObservableInput<TData>,
): OperatorFunction<TCmd, CommandResponse<TCmd, TData>> {
	return (source$: Observable<TCmd>) =>
		source$.pipe(
			map((command) =>
				createCommandExecution$({
					command,
					execute,
				}),
			),
			concatAll(),
		);
}

export const exhaustCommand =
	<TCmd extends ICommand, TData = unknown>(
		execute: (command: TCmd) => ObservableInput<TData>,
	) =>
	(source$: Observable<TCmd>) =>
		new Observable<CommandResponse<TCmd, TData>>((destination) => {
			let innerSubscription: Subscription | null = null;
			let isComplete = false;

			const checkComplete = () => {
				if (isComplete && !innerSubscription) {
					destination.complete();
				}
			};

			const sourceSubscription = source$.subscribe({
				next: (command) => {
					if (innerSubscription) {
						destination.next({
							type: "rejected",
							command,
							reason: "Pessimistic lock active.",
						});
						return;
					}

					let didCompleteSynchronously = false;
					const nextInnerSubscription = createCommandExecution$({
						command,
						execute,
					}).subscribe({
						next: (response) => {
							destination.next(response);
						},
						error: (error) => {
							destination.error(error);
						},
						complete: () => {
							didCompleteSynchronously = true;
							innerSubscription = null;
							checkComplete();
						},
					});

					if (!didCompleteSynchronously) {
						innerSubscription = nextInnerSubscription;
					}
				},
				error: (error) => {
					destination.error(error);
				},
				complete: () => {
					isComplete = true;
					checkComplete();
				},
			});

			return () => {
				sourceSubscription.unsubscribe();
				innerSubscription?.unsubscribe();
			};
		});
