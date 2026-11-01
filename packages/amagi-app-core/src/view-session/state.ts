import type { StandardSchemaV1 } from "@standard-schema/spec";
import { isEqual } from "es-toolkit/predicate";
import { useObservable } from "../rxjs/use-observable";
import { useRouteResource } from "./context";
import type { ViewKey } from "./resource";

/** The initial value needs no snapshot. */
export function useViewState<T>(
	options: () => {
		key: ViewKey;
		initial: T;
		schema: StandardSchemaV1<unknown, T>;
	},
) {
	const resource = useRouteResource(options);
	const saved = useObservable(() => resource().value$);
	return [
		() => {
			const value = saved();
			return value === undefined ? options().initial : value;
		},
		(next: T | ((current: T) => T)) => {
			const { initial } = options();
			const current = resource().value;
			const value =
				typeof next === "function"
					? (next as (current: T) => T)(
							current === undefined ? initial : current,
						)
					: next;
			if (isEqual(value, initial)) resource().clear();
			else resource().set(value);
		},
	] as const;
}
