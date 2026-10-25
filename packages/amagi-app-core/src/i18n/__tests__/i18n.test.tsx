// @vitest-environment happy-dom

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@solidjs/testing-library";
import { createMemo, Loading } from "solid-js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ClientDensity, ClientTheme } from "../../appearance";
import { navigationItems } from "../../components/layout/navigation";
import { APP_CORE_CLIENT_SETTINGS_STORAGE_KEY } from "../../settings";
import { createMemoryStorageService } from "../../storage";
import { renderApp } from "../../testing/app.fixture";
import {
	createI18n,
	formatMessageTemplate,
	getLoadedMessageCatalog,
	I18nProvider,
	loadMessageCatalog,
	paletteKeywordVariants,
	translate,
	useI18n,
} from "..";
import { ClientLocale, resolveClientLocale, supportedLocales } from "../locale";
import { en } from "../locales/en";
import { languageCommandKeys } from "../palette-keywords";

const root = document.documentElement;

afterEach(() => {
	delete root.dataset.theme;
	delete root.dataset.density;
	root.lang = "";
});

describe("message catalogs", () => {
	const messages: Record<string, string> = en;
	beforeAll(async () => {
		await Promise.all(
			supportedLocales.map((locale) => loadMessageCatalog(locale)),
		);
	});
	it.each(
		supportedLocales,
	)("checks the keys, values and placeholders of %s", async (locale) => {
		const catalog: Record<string, string> = await loadMessageCatalog(locale);
		expect(Object.keys(catalog).sort()).toEqual(Object.keys(messages).sort());
		expect(
			Object.entries(catalog).filter(([, message]) => message === ""),
		).toEqual([]);
		const placeholders = (message = "") =>
			[
				...new Set(
					[...message.matchAll(/\{(\w+)(?::[^}]*)?\}/g)].map(
						([, name]) => name,
					),
				),
			].sort();
		for (const key of Object.keys(messages)) {
			expect([key, placeholders(catalog[key])]).toEqual([
				key,
				placeholders(messages[key]),
			]);
		}
	});

	it("fills in values and picks the wording for a count", async () => {
		const { t } = createI18n(() => ClientLocale.En);
		expect(t("libraries.deleteItems", { count: 1 })).toBe("Delete 1 item");
		expect(t("libraries.deleteItems", { count: 3 })).toBe("Delete 3 items");
		expect(t("common.savedName", { name: "$& {name}" })).toBe(
			"Saved $& {name}.",
		);
		expect(
			translate({
				locale: ClientLocale.ZhCn,
				key: "libraries.deleteItems",
				params: { count: 3 },
			}),
		).toBe("删除 3 项");
		expect(getLoadedMessageCatalog(ClientLocale.ZhCn)).toBe(
			await loadMessageCatalog(ClientLocale.ZhCn),
		);
	});

	it("selects plural branches with Intl.PluralRules", () => {
		expect(
			formatMessageTemplate({
				locale: ClientLocale.En,
				template: "{count} {count:item|items}",
				params: { count: 1 },
			}),
		).toBe("1 item");
		expect(
			formatMessageTemplate({
				locale: ClientLocale.En,
				template: "{count} {count:item|items}",
				params: { count: 0 },
			}),
		).toBe("0 items");
		expect(
			formatMessageTemplate({
				locale: ClientLocale.En,
				template: "{count:zero=none|one=# item|other=# items}",
				params: { count: 1 },
			}),
		).toBe("1 item");
		expect(
			formatMessageTemplate({
				locale: ClientLocale.En,
				template: "{count:zero=none|one=# item|other=# items}",
				params: { count: 5 },
			}),
		).toBe("5 items");
		expect(
			formatMessageTemplate({
				locale: ClientLocale.En,
				template: "{count:zero=none|other=# items}",
				params: { count: 1 },
			}),
		).toBe("1 items");
		expect(
			formatMessageTemplate({
				locale: ClientLocale.En,
				template: "Saved {name}.",
				params: { name: "$& {name}" },
			}),
		).toBe("Saved $& {name}.");
	});

	it("formats numbers, lists, and relative times in the resolved locale", () => {
		const english = createI18n(() => ClientLocale.En);
		const chinese = createI18n(() => ClientLocale.ZhCn);
		expect(english.formatNumber(1234.5)).toBe("1,234.5");
		expect(chinese.formatNumber(1234.5)).toBe("1,234.5");
		expect(english.formatList(["A", "B", "C"])).toBe("A, B, and C");
		expect(chinese.formatList(["A", "B", "C"])).toBe("A、B和C");
		expect(english.formatRelativeTime(-3, "day")).toBe("3 days ago");
		expect(chinese.formatRelativeTime(-3, "day")).toBe("3天前");
	});

	it("makes the navigation and language commands searchable in every locale", async () => {
		const keys = [
			...navigationItems.map((item) => item.label),
			...Object.values(languageCommandKeys),
		];
		for (const locale of supportedLocales) {
			const catalog = await loadMessageCatalog(locale);
			for (const key of keys) {
				expect(paletteKeywordVariants(key)).toContain(catalog[key]);
			}
			expect(resolveClientLocale({ preferredLanguages: [locale] })).toBe(
				locale,
			);
		}
	});

	it("references every English key from application source", () => {
		const repoRoot = join(
			dirname(fileURLToPath(import.meta.url)),
			"../../../../..",
		);
		const catalogDir = join(
			repoRoot,
			"packages/amagi-app-core/src/i18n/locales",
		);
		const sources: string[] = [];
		const visit = (directory: string) => {
			if (directory === catalogDir || directory.startsWith(`${catalogDir}/`)) {
				return;
			}
			for (const entry of readdirSync(directory)) {
				const path = join(directory, entry);
				if (statSync(path).isDirectory()) {
					visit(path);
					continue;
				}
				if (/\.(ts|tsx)$/.test(entry)) {
					sources.push(readFileSync(path, "utf8"));
				}
			}
		};
		for (const root of [
			"packages/amagi-app-core/src",
			"apps/dashboard-web/src",
			"apps/extension-web/src",
		]) {
			visit(join(repoRoot, root));
		}
		const haystack = sources.join("\n");
		const missing = Object.keys(messages).filter(
			(key) =>
				!haystack.includes(`"${key}"`) &&
				!haystack.includes(`'${key}'`) &&
				!haystack.includes(`\`${key}\``),
		);
		expect(missing).toEqual([]);
	});

	it("formats the local calendar date in the selected language", () => {
		expect(
			createI18n(() => ClientLocale.ZhCn).formatDate("2026-12-01T12:00:00"),
		).toBe("2026年12月1日");
	});
});

describe("client preferences", () => {
	it("keeps the document in step with theme and density, and remembers them", async () => {
		const storageService = createMemoryStorageService();
		const app = await renderApp({ path: "/client-settings", storageService });
		await screen.findByRole("heading", { name: "Client Settings" });
		expect(root.lang).toBe("en");
		expect(root.dataset.theme).toBeUndefined();
		expect(root.dataset.density).toBe(ClientDensity.Comfortable);

		const theme = screen.getByRole("group", { name: "Theme" });
		fireEvent.click(within(theme).getByRole("radio", { name: "Dark" }));
		await waitFor(() => expect(root.dataset.theme).toBe("amagi-dark"));
		fireEvent.click(within(theme).getByRole("radio", { name: "Light" }));
		await waitFor(() => expect(root.dataset.theme).toBe("amagi"));
		fireEvent.click(within(theme).getByRole("radio", { name: "System" }));
		await waitFor(() => expect("theme" in root.dataset).toBe(false));

		fireEvent.click(screen.getByRole("radio", { name: "Compact" }));
		await waitFor(() =>
			expect(root.dataset.density).toBe(ClientDensity.Compact),
		);
		expect(
			await storageService.local.getJson(APP_CORE_CLIENT_SETTINGS_STORAGE_KEY),
		).toMatchObject({ theme: ClientTheme.System, density: "compact" });
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("saves a trimmed spoke alias without a native bookmark adapter", async () => {
		const storageService = createMemoryStorageService();
		await renderApp({ path: "/client-settings", storageService });
		const field = await screen.findByRole<HTMLInputElement>("textbox", {
			name: "Spoke alias",
		});
		fireEvent.input(field, { target: { value: "  Desk Mac  " } });
		const save = screen.getByRole<HTMLButtonElement>("button", {
			name: "Save spoke alias",
		});
		await waitFor(() => expect(save.disabled).toBe(false));
		fireEvent.click(save);
		await waitFor(() => expect(field.value).toBe("Desk Mac"));
		expect(
			await storageService.local.getJson(APP_CORE_CLIENT_SETTINGS_STORAGE_KEY),
		).toMatchObject({ spokeAlias: "Desk Mac" });
	});
});

describe("language", () => {
	it("switches the shell, the page, and the document at once", async () => {
		const app = await renderApp({ path: "/client-settings" });
		fireEvent.click(await screen.findByRole("radio", { name: "简体中文" }));
		expect(
			await screen.findByRole("heading", { level: 1, name: "客户端设置" }),
		).toBeTruthy();
		expect(root.lang).toBe("zh-CN");
		await waitFor(() => expect(document.title).toBe("客户端设置 · Amagi"));
		const rail = screen.getByRole("navigation", { name: "主导航" });
		expect(
			within(rail)
				.getAllByRole("link")
				.map((link) => link.querySelector("span")?.textContent),
		).toEqual([
			"书签库",
			"搜索",
			"收集",
			"同步",
			"冲突",
			"接入端",
			"保险库",
			"客户端设置",
		]);
		expect(screen.getAllByText("服务器可访问").length).toBeGreaterThan(0);

		fireEvent.click(screen.getByRole("radio", { name: "English" }));
		expect(
			await screen.findByRole("heading", { level: 1, name: "Client Settings" }),
		).toBeTruthy();
		expect(root.lang).toBe("en");
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("follows the browser language and never writes system into the document", async () => {
		expect(
			resolveClientLocale({
				locale: ClientLocale.System,
				preferredLanguages: ["zh-CN", "en-US"],
			}),
		).toBe(ClientLocale.ZhCn);
		expect(
			resolveClientLocale({
				locale: ClientLocale.System,
				preferredLanguages: ["zh-Hans"],
			}),
		).toBe(ClientLocale.ZhCn);
		expect(
			resolveClientLocale({
				locale: ClientLocale.System,
				preferredLanguages: ["fr", "zh-TW"],
			}),
		).toBe(ClientLocale.ZhCn);
		expect(
			resolveClientLocale({
				locale: ClientLocale.System,
				preferredLanguages: ["en-US"],
			}),
		).toBe(ClientLocale.En);
		expect(
			resolveClientLocale({
				locale: ClientLocale.System,
				preferredLanguages: ["ja"],
			}),
		).toBe(ClientLocale.En);
		expect(
			resolveClientLocale({
				locale: ClientLocale.ZhCn,
				preferredLanguages: ["en-US"],
			}),
		).toBe(ClientLocale.ZhCn);
		expect(
			resolveClientLocale({
				locale: ClientLocale.En,
				preferredLanguages: ["zh-CN"],
			}),
		).toBe(ClientLocale.En);

		const languages = vi.spyOn(navigator, "languages", "get");
		const language = vi.spyOn(navigator, "language", "get");
		languages.mockReturnValue(["zh-CN"]);
		language.mockReturnValue("zh-CN");
		const app = await renderApp({
			path: "/client-settings",
			preferences: { locale: ClientLocale.System },
		});
		expect(
			await screen.findByRole("heading", { level: 1, name: "客户端设置" }),
		).toBeTruthy();
		expect(root.lang).toBe("zh-CN");
		expect(app.solidDiagnostics()).toEqual([]);
		languages.mockRestore();
		language.mockRestore();
	});

	it.each([
		["/libraries", "书签库", "Libraries"],
		["/capture", "收集", "Capture"],
		["/search", "搜索", "Find a bookmark"],
		["/sync", "同步", "No sync profiles yet"],
		["/conflicts", "冲突", "No open conflicts"],
		["/spokes", "接入端", "No spokes yet"],
		["/vault", "保险库", "New vault"],
	])("shows %s in Chinese", async (path, title, english) => {
		const storageService = createMemoryStorageService();
		const app = await renderApp({
			path,
			storageService,
			preferences: { locale: ClientLocale.ZhCn },
		});
		expect(
			await screen.findByRole("heading", { level: 1, name: title }),
		).toBeTruthy();
		await waitFor(() =>
			expect(document.querySelector("#main p[role=status]")).toBeNull(),
		);
		expect(screen.queryByText(english)).toBeNull();
		// Names people gave, code, and the product's own name stay as they are.
		const words = (document.querySelector("#main")?.textContent ?? "").match(
			/[a-z]{3,} [a-z]{3,} [a-z]{3,}/gi,
		);
		expect(words).toBeNull();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("handles a pending async locale without throwing PENDING_ASYNC_UNTRACKED_READ", async () => {
		let resolveLocale!: (locale: ClientLocale) => void;
		const localePromise = new Promise<ClientLocale>((resolve) => {
			resolveLocale = resolve;
		});
		function Label() {
			const { t } = useI18n();
			return <h1>{t("common.clientSettings")}</h1>;
		}
		function Host() {
			const asyncLocale = createMemo(() => localePromise);
			return (
				<I18nProvider locale={asyncLocale()}>
					<Loading fallback={<p>waiting</p>}>
						<Label />
					</Loading>
				</I18nProvider>
			);
		}
		render(() => <Host />);
		expect(screen.getByText("waiting")).toBeTruthy();
		resolveLocale(ClientLocale.ZhCn);
		expect(
			await screen.findByRole("heading", { level: 1, name: "客户端设置" }),
		).toBeTruthy();
	});
});
