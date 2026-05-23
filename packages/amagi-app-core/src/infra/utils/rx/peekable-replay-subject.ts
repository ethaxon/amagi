import { type Observable, ReplaySubject } from "rxjs";

export type PeekableReplaySubjectState<T> =
	| { hasValue: false }
	| { hasValue: true; value: T };

export interface PeekableReplaySubject<T> {
	readonly observable: Observable<T>;
	next(value: T): void;
	error(error: unknown): void;
	complete(): void;
	readonly _internal: {
		hasValue(): boolean;
		peek(): T;
		peekState(): PeekableReplaySubjectState<T>;
	};
}

export function createPeekableReplaySubject<T>(
	bufferSize = 1,
): PeekableReplaySubject<T> {
	const replaySubject = new ReplaySubject<T>(bufferSize);
	let currentState: PeekableReplaySubjectState<T> = {
		hasValue: false,
	};

	return {
		observable: replaySubject.asObservable(),
		next(value) {
			currentState = { hasValue: true, value };
			replaySubject.next(value);
		},
		error(error) {
			replaySubject.error(error);
		},
		complete() {
			replaySubject.complete();
		},
		_internal: {
			hasValue() {
				return currentState.hasValue;
			},
			peek() {
				if (!currentState.hasValue) {
					throw new Error("PeekableReplaySubject has no current value");
				}

				return currentState.value;
			},
			peekState() {
				return currentState;
			},
		},
	};
}
