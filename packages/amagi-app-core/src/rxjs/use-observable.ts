import type { Observable } from "rxjs";
import {
	type Accessor,
	createMemo,
	createSignal,
	NotReadyError,
	onCleanup,
	type Setter,
} from "solid-js";

type ObservableState<T> =
	| { readonly kind: "pending" }
	| { readonly kind: "value"; readonly value: T }
	| { readonly kind: "error"; readonly error: unknown };

export function useObservable<T>(
	source: Observable<T> | Accessor<Observable<T>>,
): Accessor<T>;
export function useObservable<T>(
	source: Observable<T> | Accessor<Observable<T>>,
	options: { initialValue: T },
): Accessor<T>;
export function useObservable<T>(
	source: Observable<T> | Accessor<Observable<T>>,
	options?: { initialValue?: T },
): Accessor<T> {
	const hasInitial = options !== undefined && "initialValue" in options;
	const getSource = typeof source === "function" ? source : () => source;
	const state = createMemo(
		() => {
			const obs$ = getSource();
			let initialState: ObservableState<T> = hasInitial
				? { kind: "value", value: options.initialValue as T }
				: { kind: "pending" };
			let setSignal: Setter<ObservableState<T>> | null = null;
			const subscription = obs$.subscribe({
				next(value) {
					if (setSignal) {
						setSignal({ kind: "value", value });
					} else {
						initialState = { kind: "value", value };
					}
				},
				error(error) {
					if (setSignal) {
						setSignal({ kind: "error", error });
					} else {
						initialState = { kind: "error", error };
					}
				},
			});
			const [signal, setter] = createSignal<ObservableState<T>>(initialState, {
				ownedWrite: true,
			});
			setSignal = setter;
			onCleanup(() => {
				subscription.unsubscribe();
			});
			return signal;
		},
		{ sync: true },
	);

	return () => {
		const current = state()();
		if (current.kind === "error") {
			throw current.error;
		}
		if (current.kind === "pending") {
			throw new NotReadyError(state);
		}
		return current.value;
	};
}
