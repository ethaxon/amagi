export const SPOKE_ALIAS_LIMIT = 80;
export interface SpokePreferences {
	spokeAlias: string;
}
export function normalizeSpokeAlias(value: unknown): string {
	return typeof value === "string"
		? Array.from(value.trim()).slice(0, SPOKE_ALIAS_LIMIT).join("").trim()
		: "";
}

export function normalizeSpokePreferences(stored: {
	spokeAlias?: unknown;
	displayAlias?: unknown;
	spokeName?: unknown;
}): SpokePreferences {
	// An explicit clear wins over both previously stored names.
	return {
		spokeAlias: normalizeSpokeAlias(
			stored.spokeAlias ??
				(normalizeSpokeAlias(stored.displayAlias) || stored.spokeName),
		),
	};
}
