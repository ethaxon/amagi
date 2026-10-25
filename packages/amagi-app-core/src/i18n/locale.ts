export const ClientLocale = {
	System: "system",
	En: "en",
	ZhCn: "zh-CN",
} as const;
export type ClientLocale = (typeof ClientLocale)[keyof typeof ClientLocale];
/** A locale that has messages. `system` resolves to one of these. */
export type SupportedLocale = Exclude<ClientLocale, typeof ClientLocale.System>;

export const clientLocales = Object.values(ClientLocale);
export const supportedLocales = clientLocales.filter(
	(locale) => locale !== ClientLocale.System,
);

/** Autonyms remain recognizable when the interface is in another language. */
export const languageNames: Record<SupportedLocale, string> = {
	[ClientLocale.En]: "English",
	[ClientLocale.ZhCn]: "简体中文",
};

export interface IntlPreferences {
	locale: ClientLocale;
}

export function normalizeIntlPreferences(stored: {
	locale?: unknown;
}): IntlPreferences {
	return { locale: normalizeClientLocale(stored.locale) };
}

export function normalizeClientLocale(value: unknown): ClientLocale {
	return (
		clientLocales.find((locale) => locale === value) ?? ClientLocale.System
	);
}

/**
 * `system` follows the browser's language list. Anything else is already a
 * catalog locale, including an explicit choice that disagrees with the browser.
 */
export function resolveClientLocale(options?: {
	locale?: ClientLocale;
	preferredLanguages?: readonly string[];
}): SupportedLocale {
	const locale = options?.locale ?? ClientLocale.System;
	if (locale !== ClientLocale.System) {
		return locale;
	}
	const languages = options?.preferredLanguages ?? [];
	for (const tag of languages) {
		const normalized = tag.toLowerCase();
		const exact = supportedLocales.find(
			(locale) => locale.toLowerCase() === normalized,
		);
		if (exact) return exact;
		// The first catalog for a language is its regional fallback.
		const [language] = normalized.split("-");
		const fallback = supportedLocales.find(
			(locale) => locale.split("-")[0] === language,
		);
		if (fallback) return fallback;
	}
	return ClientLocale.En;
}
