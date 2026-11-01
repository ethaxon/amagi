import { type } from "arktype";
import { pickBy } from "es-toolkit/object";
import { isEqual } from "es-toolkit/predicate";
/** The values it started from, and the fields that differ. */
export const draftSchema = type("<Fields extends object>", {
	base: "Fields",
	changes: "Partial<Fields>",
});
export interface SavedDraft<T extends object> {
	base: T;
	changes: Partial<T>;
}

/** Keeps the edits whose starting value the server has not changed since. */
export function rebase<T extends object>(
	base: T,
	saved: SavedDraft<T> | undefined,
): Partial<T> {
	if (!saved) return {};
	const { changes, base: before } = saved;
	return pickBy(
		changes,
		(value, field) =>
			Object.hasOwn(base, field) &&
			isEqual(base[field], before[field]) &&
			!isEqual(base[field], value),
	) as Partial<T>;
}
