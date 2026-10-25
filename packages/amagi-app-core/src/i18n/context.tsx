import { type TemplateResolver, translator } from "@solid-primitives/i18n";
import type { JSX } from "@solidjs/web";
import {
	type Accessor,
	createContext,
	createEffect,
	createMemo,
	createRoot,
	createSignal,
	getOwner,
	useContext,
} from "solid-js";
import {
	cachedDateTimeFormat,
	cachedListFormat,
	cachedNumberFormat,
	cachedRelativeTimeFormat,
	formatMessageTemplate,
	getLoadedMessageCatalog,
	hasLoadedMessageCatalog,
	loadMessageCatalog,
	type MessageCatalog,
	type MessageKey,
	type Translate,
} from "./catalog";
import {
	ClientLocale,
	resolveClientLocale,
	type SupportedLocale,
} from "./locale";

export interface I18n {
	locale: Accessor<ClientLocale>;
	resolvedLocale: Accessor<SupportedLocale>;
	t: Translate;
	formatDate: (value: string | number | Temporal.Instant) => string;
	formatDateTime: (value: string | number | Temporal.Instant) => string;
	formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string;
	formatList: (
		values: readonly string[],
		options?: Intl.ListFormatOptions,
	) => string;
	formatRelativeTime: (
		value: number,
		unit: Intl.RelativeTimeFormatUnit,
		options?: Intl.RelativeTimeFormatOptions,
	) => string;
}

export function createI18n(
	locale: Accessor<ClientLocale>,
	languages: Accessor<readonly string[]> = () => [],
): I18n {
	return getOwner()
		? buildI18n(locale, languages)
		: createRoot(() => buildI18n(locale, languages));
}

function buildI18n(
	locale: Accessor<ClientLocale>,
	languages: Accessor<readonly string[]>,
): I18n {
	const resolvedLocale = createMemo(() =>
		resolveClientLocale({ locale: locale(), preferredLanguages: languages() }),
	);
	// Never read `resolvedLocale()` untracked during setup: `locale()` may be a
	// pending Solid 2.0 async value (e.g. settings restoring from browser.storage).
	const [catalog, setCatalog] = createSignal<MessageCatalog>(
		getLoadedMessageCatalog(ClientLocale.En),
	);
	const [catalogLocale, setCatalogLocale] = createSignal<SupportedLocale>(
		ClientLocale.En,
	);
	// A cached locale is read in the same turn. A locale still loading keeps the
	// previous catalog so the screen never flashes raw keys.
	const activeCatalog = createMemo(() => {
		const target = resolvedLocale();
		return hasLoadedMessageCatalog(target)
			? getLoadedMessageCatalog(target)
			: catalog();
	});
	const pluralLocale = createMemo(() => {
		const target = resolvedLocale();
		return hasLoadedMessageCatalog(target) ? target : catalogLocale();
	});

	createEffect(
		() => resolvedLocale(),
		(target) => {
			if (hasLoadedMessageCatalog(target)) {
				setCatalog(getLoadedMessageCatalog(target));
				setCatalogLocale(target);
				return;
			}
			let cancelled = false;
			void loadMessageCatalog(target)
				.then((loaded) => {
					if (!cancelled) {
						setCatalog(loaded);
						setCatalogLocale(target);
					}
				})
				.catch(() => undefined);
			return () => {
				cancelled = true;
			};
		},
	);

	const resolveTemplate: TemplateResolver = (template, ...args) =>
		formatMessageTemplate({
			locale: pluralLocale(),
			template,
			params: isMessageParams(args[0]) ? args[0] : undefined,
		});
	const translateCatalog = translator(activeCatalog, resolveTemplate);
	const t: Translate = ((
		key: MessageKey,
		params?: Readonly<Record<string, string | number>>,
	) => {
		const translated =
			params === undefined
				? translateCatalog(key)
				: translateCatalog(key, params);
		return typeof translated === "string" ? translated : key;
	}) as Translate;
	return {
		locale,
		resolvedLocale,
		t,
		formatDate: (value) =>
			cachedDateTimeFormat(resolvedLocale(), {
				year: "numeric",
				month: "short",
				day: "numeric",
			}).format(toEpochMilliseconds(value)),
		formatDateTime: (value) =>
			cachedDateTimeFormat(resolvedLocale(), {
				dateStyle: "medium",
				timeStyle: "short",
			}).format(toEpochMilliseconds(value)),
		formatNumber: (value, options) =>
			cachedNumberFormat(resolvedLocale(), options).format(value),
		formatList: (values, options) =>
			cachedListFormat(resolvedLocale(), options).format(values),
		formatRelativeTime: (value, unit, options) =>
			cachedRelativeTimeFormat(resolvedLocale(), options).format(value, unit),
	};
}

/**
 * Intl's Temporal formatting path does not match its instant formatting for
 * some locales, including zh-CN month names. Epoch milliseconds keep the
 * platform formatter users already see.
 */
function toEpochMilliseconds(
	value: string | number | Temporal.Instant,
): number {
	if (typeof value === "number") {
		return value;
	}
	if (typeof value !== "string") {
		return value.epochMilliseconds;
	}
	if (/(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) {
		return Temporal.Instant.from(value).epochMilliseconds;
	}
	return Temporal.PlainDateTime.from(value).toZonedDateTime(
		Temporal.Now.timeZoneId(),
	).epochMilliseconds;
}

function isMessageParams(
	value: unknown,
): value is Readonly<Record<string, string | number>> {
	if (value === null || typeof value !== "object") {
		return false;
	}
	return Object.values(value).every(
		(item) => typeof item === "string" || typeof item === "number",
	);
}

/** English outside a provider, so shared parts render on their own. */
const I18nContext = createContext<I18n>(createI18n(() => ClientLocale.En));

export function I18nProvider(props: {
	languages?: readonly string[];
	locale: ClientLocale;
	children?: JSX.Element;
}) {
	const i18n = createI18n(
		() => props.locale,
		() => props.languages ?? [],
	);
	return <I18nContext value={i18n}>{props.children}</I18nContext>;
}

export function useI18n(): I18n {
	return useContext(I18nContext);
}
