/** biome-ignore-all lint/complexity/noBannedTypes: false negative */
import {
	defer,
	firstValueFrom,
	from,
	Observable,
	type Observer,
	type OperatorFunction,
	type Subscription,
} from "rxjs";
import { concatAll, exhaustAll, map, switchAll } from "rxjs/operators";

export type ICommand<Payload = unknown, Extra extends {} = {}> = Extra & {
	readonly payload: Payload;
};

export type CommandResponse<TCmd extends ICommand, TResult = unknown> =
	| {
			readonly type: "success";
			readonly command: TCmd;
			readonly result: TResult;
	  }
	| { readonly type: "error"; readonly command: TCmd; readonly error: unknown }
	| { readonly type: "cancel"; readonly command: TCmd }
	| {
			readonly type: "rejected";
			readonly command: TCmd;
			readonly reason: string;
	  };

export interface DispatchCommandBaseOptions<
	TCmd extends ICommand,
	TResult = unknown,
> {
	readonly requests$: Pick<Observer<TCmd>, "next">;
	readonly responses$: Observable<CommandResponse<TCmd, TResult>>;
}

export interface DispatchLocalCommandOptions<
	TPayload,
	TCommandExtra extends {} = {},
	TResult = unknown,
	TCmd extends ICommand<TPayload, TCommandExtra> = ICommand<
		TPayload,
		TCommandExtra
	>,
> extends DispatchCommandBaseOptions<TCmd, TResult> {
	readonly payload: TPayload;
	readonly createCommandExtra?: (payload: TPayload) => TCommandExtra;
}

export interface DispatchCommandByIdOptions<
	TCmd extends ICommand,
	TId,
	TResult = unknown,
> extends DispatchCommandBaseOptions<TCmd, TResult> {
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

function dispatchCommandResponse$<TCmd extends ICommand, TResult>(options: {
	readonly responses$: Observable<CommandResponse<TCmd, TResult>>;
	readonly matches: (response: CommandResponse<TCmd, TResult>) => boolean;
	readonly dispatch: () => void;
}): Observable<CommandResponse<TCmd, TResult>> {
	return new Observable<CommandResponse<TCmd, TResult>>((subscriber) => {
		let settled = false;
		let responsesSubscription: Subscription | undefined;

		const cleanup = () => {
			responsesSubscription?.unsubscribe();
		};

		const settle = (callback: () => void) => {
			if (settled) {
				return;
			}
			settled = true;
			cleanup();
			callback();
		};

		responsesSubscription = options.responses$.subscribe({
			next: (response) => {
				if (!options.matches(response)) {
					return;
				}
				settle(() => {
					subscriber.next(response);
					subscriber.complete();
				});
			},
			error: (error) => {
				settle(() => {
					subscriber.error(error);
				});
			},
			complete: () => {
				settle(() => {
					subscriber.complete();
				});
			},
		});

		if (settled) {
			return cleanup;
		}

		try {
			options.dispatch();
		} catch (error) {
			settle(() => {
				subscriber.error(error);
			});
		}

		return cleanup;
	});
}

export function unwrapCommandResponse<TCmd extends ICommand, TResult>(
	response: CommandResponse<TCmd, TResult>,
): TResult {
	switch (response.type) {
		case "success":
			return response.result;
		case "error":
			throw response.error;
		case "cancel":
			throw createCommandCancellationError(response.command);
		case "rejected":
			throw createCommandRejectedError(response.command, response.reason);
	}
}

export function dispatchLocalCommand$<
	TPayload,
	TCommandExtra extends {} = {},
	TResult = unknown,
	TCmd extends ICommand<TPayload, TCommandExtra> = ICommand<
		TPayload,
		TCommandExtra
	>,
>(
	options: DispatchLocalCommandOptions<TPayload, TCommandExtra, TResult, TCmd>,
): Observable<CommandResponse<TCmd, TResult>> {
	const command = {
		payload: options.payload,
		...(options.createCommandExtra?.(options.payload) ?? {}),
	} as TCmd;

	return dispatchCommandResponse$({
		responses$: options.responses$,
		matches: (response) => response.command === command,
		dispatch: () => {
			options.requests$.next(command);
		},
	});
}

export function dispatchCommandById$<
	TCmd extends ICommand,
	TId,
	TResult = unknown,
>(
	options: DispatchCommandByIdOptions<TCmd, TId, TResult>,
): Observable<CommandResponse<TCmd, TResult>> {
	const areIdsEqual = options.areIdsEqual ?? Object.is;
	const commandId = options.selectCommandId(options.command);

	return dispatchCommandResponse$({
		responses$: options.responses$,
		matches: (response) =>
			areIdsEqual(options.selectCommandId(response.command), commandId),
		dispatch: () => {
			options.requests$.next(options.command);
		},
	});
}

export function dispatchLocalCommand<
	TPayload,
	TCommandExtra extends {} = {},
	TResult = unknown,
	TCmd extends ICommand<TPayload, TCommandExtra> = ICommand<
		TPayload,
		TCommandExtra
	>,
>(
	options: DispatchLocalCommandOptions<TPayload, TCommandExtra, TResult, TCmd>,
): Promise<TResult> {
	return firstValueFrom(
		dispatchLocalCommand$(options).pipe(map(unwrapCommandResponse)),
	);
}

export function dispatchCommandById<
	TCmd extends ICommand,
	TId,
	TResult = unknown,
>(options: DispatchCommandByIdOptions<TCmd, TId, TResult>): Promise<TResult> {
	return firstValueFrom(
		dispatchCommandById$(options).pipe(map(unwrapCommandResponse)),
	);
}

function createCommandOperator<TCmd extends ICommand, TResult = unknown>(
	execute: (command: TCmd) => Promise<TResult> | Observable<TResult>,
	flattenOperator: () => OperatorFunction<
		Observable<CommandResponse<TCmd, TResult>>,
		CommandResponse<TCmd, TResult>
	>,
	onStateEnd?: (command: TCmd) => void,
): OperatorFunction<TCmd, CommandResponse<TCmd, TResult>> {
	return (source$: Observable<TCmd>) =>
		source$.pipe(
			map((command) => {
				return new Observable<CommandResponse<TCmd, TResult>>((subscriber) => {
					let isSettled = false;

					const subscription = from(execute(command)).subscribe({
						next: (res) => {
							isSettled = true;
							subscriber.next({ type: "success", command, result: res });
							subscriber.complete();
						},
						error: (err) => {
							isSettled = true;
							subscriber.next({ type: "error", command, error: err });
							subscriber.complete();
						},
					});

					return () => {
						subscription.unsubscribe();

						onStateEnd?.(command);

						if (!isSettled) {
							subscriber.next({ type: "cancel", command });
						}
					};
				});
			}),
			flattenOperator(),
		);
}

export function switchCommand<TCmd extends ICommand, TResult = unknown>(
	execute: (command: TCmd) => Promise<TResult> | Observable<TResult>,
): OperatorFunction<TCmd, CommandResponse<TCmd, TResult>> {
	return createCommandOperator(execute, switchAll);
}

export function concatCommand<TCmd extends ICommand, TResult = unknown>(
	execute: (command: TCmd) => Promise<TResult> | Observable<TResult>,
): OperatorFunction<TCmd, CommandResponse<TCmd, TResult>> {
	return createCommandOperator(execute, concatAll);
}

export const exhaustCommand =
	<TCmd extends ICommand, TResult = unknown>(
		execute: (command: TCmd) => Promise<TResult> | Observable<TResult>,
	) =>
	(source$: Observable<TCmd>) =>
		defer(() => {
			let isLocked = false;

			return source$.pipe(
				map((command) => {
					if (isLocked) {
						return from([
							{
								type: "rejected" as const,
								command,
								reason: "Pessimistic lock active.",
							},
						]);
					}

					isLocked = true;

					return new Observable<CommandResponse<TCmd, TResult>>(
						(subscriber) => {
							let isSettled = false;

							const subscription = from(execute(command)).subscribe({
								next: (res) => {
									isSettled = true;
									subscriber.next({ type: "success", command, result: res });
									subscriber.complete();
								},
								error: (err) => {
									isSettled = true;
									subscriber.next({ type: "error", command, error: err });
									subscriber.complete();
								},
							});

							return () => {
								subscription.unsubscribe();
								isLocked = false;

								if (!isSettled) {
									subscriber.next({ type: "cancel", command });
								}
							};
						},
					);
				}),
				exhaustAll(),
			);
		});
