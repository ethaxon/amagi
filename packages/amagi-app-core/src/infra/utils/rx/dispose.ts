import type { Subject } from "rxjs";

// biome-ignore lint/suspicious/noExplicitAny: false negative
export function makeSubjectAutoDisposable<T extends Subject<any>>(
	subject: T,
	destoryRef: { onDestroy: (callback: VoidFunction) => void },
): T {
	destoryRef.onDestroy(() => subject.complete());
	return subject;
}
