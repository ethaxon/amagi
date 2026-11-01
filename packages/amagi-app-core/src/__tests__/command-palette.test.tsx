// @vitest-environment happy-dom

import { fireEvent, screen, waitFor, within } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
	AppCoreApi,
	AppCoreSearchBookmarksOptions,
	AppCoreSearchBookmarksResponse,
	AppCoreVaultLibrarySummaryView,
} from "../api-client";
import { renderApp, testLibrary } from "../testing/app.fixture";
import { bookmarkNode } from "../testing/bookmark.fixture";

type Search = (
	options?: AppCoreSearchBookmarksOptions,
) => Promise<AppCoreSearchBookmarksResponse>;

const rustBook = {
	node: bookmarkNode({
		id: "book",
		parentId: "rust",
		title: "The Rust Book",
		url: "https://www.doc.rust-lang.org/book/",
		meta: {
			description: null,
			tags: ["systems"],
			starred: false,
			readingState: null,
		},
	}),
	libraryKind: "normal" as const,
	libraryName: "Daily library",
	path: ["Daily library", "Rust"],
};

const unlockedVault: AppCoreVaultLibrarySummaryView = {
	...testLibrary,
	id: "vault-1",
	kind: "vault" as const,
	name: "Private",
	unlocked: true,
	unlockSessionId: "session-1",
	expiresAt: "2999-01-01T00:00:00Z",
	authMethod: "webauthn",
};

afterEach(() => {
	delete document.documentElement.dataset.theme;
	delete document.documentElement.dataset.density;
});

const palette = () => screen.queryByRole("dialog", { name: "Command palette" });
const inPalette = () =>
	within(screen.getByRole("dialog", { name: /Command palette|命令面板/ }));
const pressCommandK = (modifier: "metaKey" | "ctrlKey" = "metaKey") =>
	fireEvent.keyDown(document.body, { key: "k", [modifier]: true });

async function openPalette(client?: Partial<AppCoreApi>) {
	const app = await renderApp({ path: "/spokes", client });
	await screen.findByText("No spokes yet");
	pressCommandK();
	const box = await screen.findByRole<HTMLInputElement>("combobox", {
		name: "Go to, run a command, or find a bookmark",
	});
	return {
		...app,
		box,
		options: () =>
			inPalette()
				.queryAllByRole("option")
				.map((option) => option.textContent ?? ""),
		active: () =>
			inPalette().queryByRole("option", { selected: true })?.textContent ??
			null,
		type: (value: string) => fireEvent.input(box, { target: { value } }),
		press: (key: string) => fireEvent.keyDown(box, { key }),
	};
}

describe("CommandPalette", () => {
	it("opens and closes with ⌘K, Ctrl+K, Escape, and the buttons in the shell", async () => {
		const app = await openPalette();
		expect(palette()).toBeTruthy();
		expect(document.activeElement).toBe(app.box);
		pressCommandK();
		await waitFor(() => expect(palette()).toBeNull());

		pressCommandK("ctrlKey");
		await waitFor(() => expect(palette()).toBeTruthy());
		fireEvent.keyDown(inPalette().getByRole("combobox"), { key: "Escape" });
		await waitFor(() => expect(palette()).toBeNull());

		const triggers = screen.getAllByTitle("Open command palette");
		expect(triggers).toHaveLength(2);
		for (const trigger of triggers) {
			fireEvent.click(trigger);
			await waitFor(() => expect(palette()).toBeTruthy());
			pressCommandK();
			await waitFor(() => expect(palette()).toBeNull());
		}
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("lists pages, normal libraries, and actions, and asks for no bookmarks", async () => {
		const searchBookmarks = vi.fn<Search>();
		const app = await openPalette({ searchBookmarks });
		const group = async (name: string) =>
			within(await screen.findByRole("group", { name }))
				.getAllByRole("option")
				.map((option) => option.textContent);
		expect(await group("Go to")).toEqual([
			"Libraries",
			"Search",
			"Capture",
			"Sync",
			"Conflicts",
			"Spokes",
			"Vault",
			"Client Settings",
		]);
		expect(await group("Libraries")).toEqual(["Daily library"]);
		expect(await group("Actions")).toEqual([
			"Theme: SystemCurrent",
			"Theme: Light",
			"Theme: Dark",
			"Language: SystemCurrent",
			"Language: English",
			"Language: 简体中文",
			"Density: ComfortableCurrent",
			"Density: Compact",
		]);
		expect(searchBookmarks).not.toHaveBeenCalled();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("moves with the arrows, wraps around, and runs with Enter", async () => {
		const app = await openPalette();
		expect(app.active()).toBe("Libraries");
		app.press("ArrowDown");
		await waitFor(() => expect(app.active()).toBe("Search"));
		app.press("ArrowDown");
		await waitFor(() => expect(app.active()).toBe("Capture"));
		expect(app.box.getAttribute("aria-activedescendant")).toBe(
			inPalette().getByRole("option", { selected: true }).id,
		);
		app.press("ArrowUp");
		await waitFor(() => expect(app.active()).toBe("Search"));
		app.press("ArrowUp");
		await waitFor(() => expect(app.active()).toBe("Libraries"));
		app.press("ArrowUp");
		await waitFor(() => expect(app.active()).toBe("Density: Compact"));
		app.press("ArrowDown");
		await waitFor(() => expect(app.active()).toBe("Libraries"));

		app.type("sync");
		await waitFor(() => expect(app.active()).toBe("Sync"));
		app.press("Enter");
		await waitFor(() => expect(app.history.location.pathname).toBe("/sync"));
		expect(palette()).toBeNull();
	});

	it("opens a library", async () => {
		const app = await openPalette();
		await screen.findByRole("option", { name: "Daily library" });
		app.type("daily");
		await waitFor(() => expect(app.active()).toBe("Daily library"));
		app.press("Enter");
		await waitFor(() =>
			expect(app.history.location.href).toBe("/libraries/library"),
		);
	});

	it("sets theme, density, and language, which commands then follow", async () => {
		const app = await openPalette();
		app.type("theme dark");
		await waitFor(() => expect(app.active()).toBe("Theme: Dark"));
		app.press("Enter");
		await waitFor(() =>
			expect(document.documentElement.dataset.theme).toBe("amagi-dark"),
		);

		pressCommandK();
		fireEvent.click(
			await screen.findByRole("option", { name: "Density: Compact" }),
		);
		await waitFor(() =>
			expect(document.documentElement.dataset.density).toBe("compact"),
		);

		pressCommandK();
		fireEvent.click(await screen.findByRole("option", { name: /简体中文/ }));
		await waitFor(() => expect(document.documentElement.lang).toBe("zh-CN"));
		expect(
			await screen.findByRole("heading", { level: 1, name: "接入端" }),
		).toBeTruthy();

		// Either language finds a command.
		pressCommandK();
		const box = await screen.findByRole("combobox", {
			name: "前往、执行命令或查找书签",
		});
		fireEvent.input(box, { target: { value: "language english" } });
		await waitFor(() => expect(app.active()).toBe("语言：English"));
		fireEvent.keyDown(box, { key: "Enter" });
		await waitFor(() => expect(document.documentElement.lang).toBe("en"));
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("searches bookmarks once typing pauses, never in vaults, and opens one", async () => {
		const searchBookmarks = vi.fn<Search>(async () => ({
			items: [rustBook],
			totalCount: 1,
			nextCursor: null,
		}));
		const app = await openPalette({ searchBookmarks });
		app.type("r");
		await waitFor(() => expect(app.options().at(-1)).toBe("Search for “r”"));
		app.type("ru");
		app.type("rus");
		app.type("rust");
		const option = await screen.findByRole("option", { name: /The Rust Book/ });
		expect(option.textContent).toBe(
			"The Rust Booksystemsdoc.rust-lang.org/book/",
		);
		expect(searchBookmarks.mock.calls).toEqual([[{ q: "rust", limit: 8 }]]);
		await waitFor(() => expect(app.active()).toBe(option.textContent));
		app.press("Enter");
		await waitFor(() =>
			expect(app.history.location.href).toBe(
				"/libraries/library/rust?nodeId=book",
			),
		);
		expect(palette()).toBeNull();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("drops results of an earlier query and says when a search fails", async () => {
		const searchBookmarks = vi.fn<Search>(async (options) => {
			if (options?.q === "rust") {
				return { items: [rustBook], totalCount: 1, nextCursor: null };
			}
			throw new Error("search is down");
		});
		const app = await openPalette({ searchBookmarks });
		app.type("rust");
		await screen.findByRole("option", { name: /The Rust Book/ });
		app.type("rustic");
		await waitFor(() =>
			expect(
				screen.queryByRole("option", { name: /The Rust Book/ }),
			).toBeNull(),
		);
		expect(
			await screen.findByText("Bookmarks could not be searched"),
		).toBeTruthy();
		expect(app.options()).toEqual(["Search for “rustic”"]);
		app.press("Enter");
		await waitFor(() =>
			expect(app.history.location.href).toBe("/search?q=rustic"),
		);
	});

	it("locks unlocked vaults, and offers it only then", async () => {
		const lockVaultLibrary = vi.fn(async (libraryId: string) => ({
			libraryId,
			locked: true,
		}));
		let vaults: AppCoreVaultLibrarySummaryView[] = [unlockedVault];
		const app = await openPalette({
			listVaultLibraries: async () => vaults,
			lockVaultLibrary:
				lockVaultLibrary as unknown as AppCoreApi["lockVaultLibrary"],
		});
		const option = await screen.findByRole("option", {
			name: "Lock unlocked vaults",
		});
		vaults = [
			{
				...unlockedVault,
				unlocked: false,
				expiresAt: null,
				unlockSessionId: null,
				authMethod: null,
			},
		];
		fireEvent.click(option);
		await waitFor(() =>
			expect(lockVaultLibrary.mock.calls).toEqual([["vault-1"]]),
		);
		expect(await screen.findByText("1 vault locked.")).toBeTruthy();
		pressCommandK();
		await screen.findByRole("option", { name: "Daily library" });
		expect(
			screen.queryByRole("option", { name: "Lock unlocked vaults" }),
		).toBeNull();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("stays out of the way of another dialog", async () => {
		await renderApp({ path: "/libraries/library?dialog=settings" });
		await screen.findByRole("textbox", { name: "Library name" });
		const event = new KeyboardEvent("keydown", {
			bubbles: true,
			cancelable: true,
			key: "k",
			metaKey: true,
		});
		document.body.dispatchEvent(event);
		expect(event.defaultPrevented).toBe(false);
		expect(palette()).toBeNull();
	});

	it("leaves / to the search page and its field", async () => {
		const app = await renderApp({ path: "/spokes" });
		await screen.findByText("No spokes yet");
		fireEvent.keyDown(document.body, { key: "/" });
		const field = await screen.findByRole("searchbox");
		expect(app.history.location.pathname).toBe("/search");
		expect(palette()).toBeNull();
		field.blur();
		fireEvent.keyDown(document.body, { key: "/" });
		expect(document.activeElement).toBe(field);
	});
});
