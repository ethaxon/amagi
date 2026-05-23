import { BehaviorSubject, type Observable, ReplaySubject } from "rxjs";

type PeekableReplaySubjectState<T> =
	| { kind: "empty" }
	| { kind: "value"; value: T };

export interface PeekableReplaySubject<T> {
	readonly observable: Observable<T>;
	next(value: T): void;
	error(error: unknown): void;
	complete(): void;
	readonly _internal: {
		hasValue(): boolean;
		peek(): T;
		peekOrUndefined(): T | undefined;
	};
}

export function createPeekableReplaySubject<T>(
	bufferSize = 1,
): PeekableReplaySubject<T> {
	const replaySubject = new ReplaySubject<T>(bufferSize);
	const currentValueSubject = new BehaviorSubject<
		PeekableReplaySubjectState<T>
	>({
		kind: "empty",
	});

	return {
		observable: replaySubject.asObservable(),
		next(value) {
			currentValueSubject.next({ kind: "value", value });
			replaySubject.next(value);
		},
		error(error) {
			currentValueSubject.error(error);
			replaySubject.error(error);
		},
		complete() {
			currentValueSubject.complete();
			replaySubject.complete();
		},
		_internal: {
			hasValue() {
				return currentValueSubject.getValue().kind === "value";
			},
			peek() {
				const current = currentValueSubject.getValue();
				if (current.kind !== "value") {
					throw new Error("PeekableReplaySubject has no current value");
				}

				return current.value;
			},
			peekOrUndefined() {
				const current = currentValueSubject.getValue();
				return current.kind === "value" ? current.value : undefined;
			},
		},
	};
}
