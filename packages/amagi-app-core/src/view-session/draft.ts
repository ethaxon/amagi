import type { StandardSchemaV1 } from "@standard-schema/spec";
import { createEffect, createMemo } from "solid-js";
import { useObservable } from "../rxjs/use-observable";
import { useRouteResource } from "./context";
import { rebase, type SavedDraft } from "./draft-values";
import type { ViewKey, ViewResource } from "./resource";

/** A route-scoped draft. A change of edited object releases the preceding entry. */
export function useDraft<T extends object>(
	options: () => {
		/** Names what is being edited, within the route that shows it. */
		key: ViewKey;
		/** The saved values; an edit is dropped once they agree or move on. */
		base: T;
		schema: StandardSchemaV1<unknown, SavedDraft<NoInfer<T>>>;
	},
) {
	const resource = useRouteResource<SavedDraft<T>>(options);
	const saved = useObservable(() => resource().value$);
	const values = createMemo(() => {
		const { base } = options();
		return { ...base, ...rebase(base, saved()) };
	});

	// Drop fields acknowledged by the server, even after a partial save.
	function keep(
		current: ViewResource<SavedDraft<T>>,
		base: T,
		changes: Partial<T>,
	) {
		if (Object.keys(changes).length === 0) current.clear();
		else current.set({ base, changes });
	}
	createEffect(
		() => ({ base: options().base, current: resource(), draft: saved() }),
		({ base, current, draft }) => {
			if (draft && current.value)
				keep(current, base, rebase(base, current.value));
		},
	);
	const change = (patch: Partial<T>) => {
		const { base } = options();
		const changes = { ...rebase(base, resource().value), ...patch };
		keep(resource(), base, rebase(base, { base, changes }));
	};
	return {
		values,
		change,
		reset: () => {
			resource().clear();
		},
		field<K extends keyof T>(name: K) {
			return [
				() => values()[name],
				(value: T[K]) => change({ [name]: value } as unknown as Partial<T>),
			] as const;
		},
	};
}
