export const ClientTheme = {
	System: "system",
	Light: "light",
	Dark: "dark",
} as const;
export type ClientTheme = (typeof ClientTheme)[keyof typeof ClientTheme];

export const ClientDensity = {
	Comfortable: "comfortable",
	Compact: "compact",
} as const;
export type ClientDensity = (typeof ClientDensity)[keyof typeof ClientDensity];

export interface AppearancePreferences {
	theme: ClientTheme;
	density: ClientDensity;
}

export function normalizeAppearance(stored: {
	theme?: unknown;
	density?: unknown;
}): AppearancePreferences {
	return {
		theme:
			Object.values(ClientTheme).find((value) => value === stored.theme) ??
			ClientTheme.System,
		density:
			Object.values(ClientDensity).find((value) => value === stored.density) ??
			ClientDensity.Comfortable,
	};
}
