import { ReplaySubject } from "rxjs";

export type PeekableReplaySubjectState<T> =
	| { hasValue: false }
	| { hasValue: true; value: T };

export class PeekableReplaySubject<T> extends ReplaySubject<T> {
	readonly observable = this.asObservable();
	currentState: PeekableReplaySubjectState<T> = { hasValue: false };
	_internal = {
		hasValue: () => {
			return this.currentState.hasValue;
		},
		peek: () => {
			if (!this.currentState.hasValue) {
				throw new Error("PeekableReplaySubject has no current value");
			}

			return this.currentState.value;
		},
		peekState: () => {
			return this.currentState;
		},
	};
	override next(value: T) {
		this.currentState = { hasValue: true, value };
		super.next(value);
	}
}

export function createPeekableReplaySubject<T>(
	bufferSize = 1,
): PeekableReplaySubject<T> {
	return new PeekableReplaySubject<T>(bufferSize);
}
