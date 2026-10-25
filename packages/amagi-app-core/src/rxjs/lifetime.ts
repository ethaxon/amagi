import {
	connectable,
	type Observable,
	ReplaySubject,
	type Subject,
	takeUntil,
} from "rxjs";

// biome-ignore lint/suspicious/noExplicitAny: false negative
export function makeSubjectAutoDisposable<T extends Subject<any>>(
	subject: T,
	destroyRef: { onDestroy: (callback: VoidFunction) => void },
): T {
	destroyRef.onDestroy(() => subject.complete());
	return subject;
}

export function shareReplaySinceUntil<T>(
	source: Observable<T>,
	until: Observable<unknown>,
	since: Observable<unknown>,
): Observable<T> {
	const source$ = connectable(source.pipe(takeUntil(until)), {
		connector: () => new ReplaySubject<T>(1),
		resetOnDisconnect: false,
	});
	since.pipe(takeUntil(until)).subscribe(() => source$.connect());
	return source$;
}
