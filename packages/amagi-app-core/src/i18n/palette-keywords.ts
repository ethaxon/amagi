import type { SimpleMessageKey } from "./catalog";
import { ClientLocale, type SupportedLocale, supportedLocales } from "./locale";
import { enPaletteKeywords } from "./locales/en/palette-keywords";
import { zhCnPaletteKeywords } from "./locales/zh-cn/palette-keywords";

export type PaletteKeywordKey = keyof typeof enPaletteKeywords;

/** Only these small slices of lazy catalogs are needed for cross-language search. */
export const paletteKeywords = {
	[ClientLocale.En]: enPaletteKeywords,
	[ClientLocale.ZhCn]: zhCnPaletteKeywords,
} satisfies Record<SupportedLocale, Record<PaletteKeywordKey, string>>;

export const languageCommandKeys = {
	[ClientLocale.System]: "palette.languageSystem",
	[ClientLocale.En]: "palette.languageEn",
	[ClientLocale.ZhCn]: "palette.languageZhCn",
} as const satisfies Record<ClientLocale, PaletteKeywordKey>;

export function paletteKeywordVariants(
	key: SimpleMessageKey,
): readonly string[] {
	if (!Object.hasOwn(enPaletteKeywords, key)) return [];
	return supportedLocales.map(
		(locale) => paletteKeywords[locale][key as PaletteKeywordKey],
	);
}
