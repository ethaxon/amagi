import { describe, expect, it, vi } from "vitest";
import { createPeekableReplaySubject } from "../infra/utils/rx/peekable-replay-subject";

describe("createPeekableReplaySubject", () => {
	it("does not publish until a first value exists and exposes a guarded internal peek", () => {
		const subject = createPeekableReplaySubject<string>();
		const observer = vi.fn();
		const subscription = subject.observable.subscribe(observer);

		expect(observer).not.toHaveBeenCalled();
		expect(subject._internal.hasValue()).toBe(false);
		expect(subject._internal.peekState()).toEqual({ hasValue: false });
		expect(() => subject._internal.peek()).toThrow(
			"PeekableReplaySubject has no current value",
		);

		subject.next("alpha");

		expect(observer).toHaveBeenCalledWith("alpha");
		expect(subject._internal.hasValue()).toBe(true);
		expect(subject._internal.peek()).toBe("alpha");
		expect(subject._internal.peekState()).toEqual({
			hasValue: true,
			value: "alpha",
		});

		subscription.unsubscribe();
	});

	it("preserves explicit null and undefined values instead of conflating them with empty state", () => {
		const undefinedSubject = createPeekableReplaySubject<string | undefined>();
		const nullSubject = createPeekableReplaySubject<string | null>();

		undefinedSubject.next(undefined);
		nullSubject.next(null);

		expect(undefinedSubject._internal.peekState()).toEqual({
			hasValue: true,
			value: undefined,
		});
		expect(nullSubject._internal.peekState()).toEqual({
			hasValue: true,
			value: null,
		});
		expect(undefinedSubject._internal.peek()).toBeUndefined();
		expect(nullSubject._internal.peek()).toBeNull();
	});

	it("replays the configured buffer to late subscribers", () => {
		const subject = createPeekableReplaySubject<number>(2);

		subject.next(1);
		subject.next(2);
		subject.next(3);

		const values: number[] = [];
		const subscription = subject.observable.subscribe((value) => {
			values.push(value);
		});

		expect(values).toEqual([2, 3]);
		expect(subject._internal.peek()).toBe(3);

		subscription.unsubscribe();
	});
});
