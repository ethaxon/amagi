import {
	ClientLocale,
	resolveClientLocale,
	type SupportedLocale,
} from "./locale";
import { en } from "./locales/en";

type Messages = typeof en;

export type MessageKey = keyof Messages;

type PlaceholderName<Text extends string> =
	Text extends `${string}{${infer Body}}${infer Rest}`
		?
				| (Body extends `${infer Name}:${string}` ? Name : Body)
				| PlaceholderName<Rest>
		: never;

/** Keys whose message takes no values, for label tables. */
export type SimpleMessageKey = {
	[Key in MessageKey]: Messages[Key] extends `${string}{${string}`
		? never
		: Key;
}[MessageKey];

export type MessageParams<Key extends MessageKey> = Record<
	PlaceholderName<Messages[Key]>,
	string | number
>;

export interface Translate {
	(key: SimpleMessageKey): string;
	<Key extends MessageKey>(key: Key, params: MessageParams<Key>): string;
}

export type MessageCatalog = Readonly<Record<MessageKey, string>>;

export interface TranslateOptions {
	locale: ClientLocale;
	key: MessageKey;
	params?: Readonly<Record<string, string | number>>;
}

export interface FormatMessageTemplateOptions {
	locale: SupportedLocale;
	template: string;
	params?: Readonly<Record<string, string | number>>;
}

const pluralCategories = [
	"zero",
	"one",
	"two",
	"few",
	"many",
	"other",
] as const;

const loadedCatalogs = new Map<SupportedLocale, MessageCatalog>([
	[ClientLocale.En, en],
]);
const pendingCatalogs = new Map<SupportedLocale, Promise<MessageCatalog>>();

const pluralRulesCache = new Map<string, Intl.PluralRules>();
const dateTimeFormats = new Map<string, Intl.DateTimeFormat>();
const numberFormats = new Map<string, Intl.NumberFormat>();
const listFormats = new Map<string, Intl.ListFormat>();
const relativeTimeFormats = new Map<string, Intl.RelativeTimeFormat>();

export function loadMessageCatalog(
	locale: SupportedLocale,
): Promise<MessageCatalog> {
	const cached = loadedCatalogs.get(locale);
	if (cached) {
		return Promise.resolve(cached);
	}
	const pending = pendingCatalogs.get(locale);
	if (pending) {
		return pending;
	}
	const loading = importCatalog(locale)
		.then((catalog) => {
			loadedCatalogs.set(locale, catalog);
			pendingCatalogs.delete(locale);
			return catalog;
		})
		.catch((error: unknown) => {
			pendingCatalogs.delete(locale);
			throw error;
		});
	pendingCatalogs.set(locale, loading);
	return loading;
}

async function importCatalog(locale: SupportedLocale): Promise<MessageCatalog> {
	switch (locale) {
		case ClientLocale.ZhCn: {
			const module = await import("./locales/zh-cn");
			return module.zhCn;
		}
		case ClientLocale.En:
			return en;
		default: {
			const unreachable: never = locale;
			return unreachable;
		}
	}
}

/** The catalog when it is already loaded; English until a lazy locale arrives. */
export function getLoadedMessageCatalog(
	locale: SupportedLocale,
): MessageCatalog {
	return loadedCatalogs.get(locale) ?? en;
}

export function hasLoadedMessageCatalog(locale: SupportedLocale): boolean {
	return loadedCatalogs.has(locale);
}

export function translate(options: TranslateOptions): string {
	const locale = resolveClientLocale({ locale: options.locale });
	return formatMessageTemplate({
		locale: hasLoadedMessageCatalog(locale) ? locale : ClientLocale.En,
		template: getLoadedMessageCatalog(locale)[options.key],
		params: options.params,
	});
}

/**
 * `{name}` inserts a value. `{count:one|other}` keeps the old two-way choice,
 * with `#` standing for the number. `{count:zero=…|one=…|other=…}` follows
 * `Intl.PluralRules` so a language with more than two forms can be added later.
 */
export function formatMessageTemplate(
	options: FormatMessageTemplateOptions,
): string {
	const params = options.params;
	return options.template.replace(
		/\{(\w+)(?::([^}]+))?\}/g,
		(placeholder, name: string, body: string | undefined) => {
			const value = params?.[name];
			if (value === undefined) {
				return placeholder;
			}
			const text = String(value);
			if (body === undefined) {
				return text;
			}
			const branch = pluralBranch(body, pluralCategory(options.locale, value));
			// A function, so `$` in the value is not treated as a replacement pattern.
			return branch.replace(/#/g, () => text);
		},
	);
}

export function cachedDateTimeFormat(
	locale: SupportedLocale,
	options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
	// English follows the reader's own region, which a fixed `en` would override.
	const locales = locale === ClientLocale.En ? undefined : [locale];
	return cached(
		dateTimeFormats,
		intlCacheKey(locales?.[0], options),
		() => new Intl.DateTimeFormat(locales, options),
	);
}

export function cachedNumberFormat(
	locale: SupportedLocale,
	options?: Intl.NumberFormatOptions,
): Intl.NumberFormat {
	return cached(
		numberFormats,
		intlCacheKey(locale, options),
		() => new Intl.NumberFormat(locale, options),
	);
}

export function cachedListFormat(
	locale: SupportedLocale,
	options?: Intl.ListFormatOptions,
): Intl.ListFormat {
	return cached(
		listFormats,
		intlCacheKey(locale, options),
		() => new Intl.ListFormat(locale, options),
	);
}

export function cachedRelativeTimeFormat(
	locale: SupportedLocale,
	options?: Intl.RelativeTimeFormatOptions,
): Intl.RelativeTimeFormat {
	return cached(
		relativeTimeFormats,
		intlCacheKey(locale, options),
		() => new Intl.RelativeTimeFormat(locale, options),
	);
}

function pluralCategory(
	locale: SupportedLocale,
	value: string | number,
): Intl.LDMLPluralRule {
	const numeric = Number(value);
	if (!Number.isFinite(numeric)) {
		return "other";
	}
	return cached(
		pluralRulesCache,
		locale,
		() => new Intl.PluralRules(locale),
	).select(numeric);
}

function pluralBranch(body: string, category: Intl.LDMLPluralRule): string {
	const explicit = new Map<string, string>();
	let named = true;
	for (const part of body.split("|")) {
		const separator = part.indexOf("=");
		const name = separator < 0 ? "" : part.slice(0, separator);
		if (
			separator < 0 ||
			!pluralCategories.includes(name as (typeof pluralCategories)[number])
		) {
			named = false;
			break;
		}
		explicit.set(name, part.slice(separator + 1));
	}
	if (named && explicit.size > 0) {
		return explicit.get(category) ?? explicit.get("other") ?? "";
	}
	const separator = body.indexOf("|");
	if (separator < 0) {
		return body;
	}
	const one = body.slice(0, separator);
	const other = body.slice(separator + 1);
	return category === "one" ? one : other;
}

function intlCacheKey(
	locale: string | undefined,
	options: object | undefined,
): string {
	return `${locale ?? ""}\0${JSON.stringify(options ?? null)}`;
}

function cached<T>(cache: Map<string, T>, key: string, create: () => T): T {
	const existing = cache.get(key);
	if (existing) {
		return existing;
	}
	const created = create();
	cache.set(key, created);
	return created;
}
