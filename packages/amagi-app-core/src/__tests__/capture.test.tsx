// @vitest-environment happy-dom

import { fireEvent, screen, waitFor, within } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import type {
	AppCoreApi,
	AppCoreBatchCreateNodesResponse,
	AppCoreLookupNodesByUrlResponse,
} from "../api-client";
import {
	APP_CORE_CAPTURE_TARGET_STORAGE_KEY,
	type AppCoreTabCaptureClient,
} from "../capture";
import {
	draftFromShare,
	parseWebAddress,
	sessionFolderTitle,
} from "../capture/draft";
import { createI18n } from "../i18n";
import { createMemoryStorageService } from "../storage";
import { renderApp, testLibrary } from "../testing/app.fixture";
import { bookmarkNode, libraryNodes } from "../testing/bookmark.fixture";

type CreateNode = AppCoreApi["createNode"];
type Lookup = AppCoreApi["lookupNodesByUrl"];
type BatchCreate = AppCoreApi["batchCreateNodes"];

const creates = () =>
	vi.fn<CreateNode>(async ({ input }) =>
		bookmarkNode({ id: "new", title: input.title, url: input.url ?? null }),
	);

const nothingFound: AppCoreLookupNodesByUrlResponse = {
	normalizedUrl: "",
	matches: [],
};

const found: AppCoreLookupNodesByUrlResponse = {
	normalizedUrl: "https://example.com/guide",
	matches: [
		{
			node: bookmarkNode({
				id: "book",
				parentId: "rust",
				title: "The guide",
				url: "https://example.com/guide",
			}),
			libraryKind: "normal" as const,
			libraryName: "Daily library",
			path: ["Daily", "Dev", "Rust"],
		},
	],
};

function fakeTabs(
	overrides: Partial<AppCoreTabCaptureClient> = {},
): AppCoreTabCaptureClient {
	return {
		getActiveTab: async () => ({
			url: "https://tab.example/",
			title: "The tab",
		}),
		listWindowTabs: async () => [
			{ url: "https://one.example/", title: "One" },
			{ url: "https://two.example/a", title: "" },
			{ url: "https://one.example/", title: "One again" },
		],

		...overrides,
	};
}

const field = (label: string) =>
	screen.findByLabelText<HTMLInputElement>(label);

/** The button waits for the library's folders. */
async function saveButton() {
	const button = await screen.findByRole<HTMLButtonElement>("button", {
		name: "Save bookmark",
	});
	await waitFor(() => expect(button.disabled).toBe(false));
	return button;
}

describe("shared text", () => {
	it.each([
		["https://a.example/x", "https://a.example/x", ""],
		["Read this: https://a.example/x.", "https://a.example/x", "Read this:"],
		[
			"Before https://a.example/x?q=1#h after https://b.example/",
			"https://a.example/x?q=1#h",
			"Before after https://b.example/",
		],
		[
			"(see https://en.wikipedia.org/wiki/Rust_(language))",
			"https://en.wikipedia.org/wiki/Rust_(language)",
			"(see",
		],
		["看看 https://a.example/，很好", "https://a.example/", "看看，很好"],
		[
			"Worth reading https://a.example/. Start here",
			"https://a.example/",
			"Worth reading. Start here",
		],
		["no address here", "", "no address here"],
		["ftp://a.example/", "", "ftp://a.example/"],
	])("finds the address in %j", (text, url, notes) => {
		expect(draftFromShare({ text })).toMatchObject({ url, notes });
	});

	it("keeps the text whole when the address came on its own", () => {
		expect(
			draftFromShare({
				url: " https://a.example/ ",
				title: " A ",
				text: "Quote from https://b.example/",
			}),
		).toMatchObject({
			url: "https://a.example/",
			title: "A",
			notes: "Quote from https://b.example/",
		});
	});

	it("takes web addresses only", () => {
		expect(parseWebAddress("example.org/page")).toBe(
			"https://example.org/page",
		);
		expect(parseWebAddress("HTTP://example.org")).toBe("HTTP://example.org");
		expect(parseWebAddress("javascript:alert(1)")).toBeNull();
		expect(parseWebAddress("two words")).toBeNull();
		expect(
			sessionFolderTitle(
				Temporal.PlainDate.from("2026-12-01"),
				createI18n(() => "en").t,
			),
		).toBe("Session 2026-12-01");
	});
});

describe("Capture route", () => {
	it("fills in what a share sheet sends and saves it in one request", async () => {
		const createNode = creates();
		const updateNodeMeta = vi.fn();
		const app = await renderApp({
			path: `/capture?title=2026&url=&text=${encodeURIComponent(
				"Worth a read https://example.com/guide",
			)}`,
			client: { createNode, updateNodeMeta },
		});
		expect((await field("Address")).value).toBe("https://example.com/guide");
		expect((await field("Title")).value).toBe("2026");
		expect((await field("Notes")).value).toBe("Worth a read");
		const tags = await field("Tags");
		fireEvent.input(tags, { target: { value: "Rust, docs," } });
		const star = screen.getByRole("button", { name: "Starred" });
		fireEvent.click(star);
		await waitFor(() => expect(star.getAttribute("aria-pressed")).toBe("true"));
		const button = await saveButton();
		const invalidate = vi.spyOn(app.queryClient, "invalidateQueries");
		fireEvent.change(await field("Folder"), { target: { value: "rust" } });
		await waitFor(() =>
			expect((screen.getByLabelText("Folder") as HTMLSelectElement).value).toBe(
				"rust",
			),
		);
		fireEvent.click(button);
		await waitFor(async () => expect((await field("Address")).value).toBe(""));
		expect(createNode.mock.calls).toEqual([
			[
				{
					libraryId: "library",
					input: {
						parentId: "rust",
						nodeType: "bookmark",
						title: "2026",
						url: "https://example.com/guide",
						meta: {
							description: "Worth a read",
							tags: ["rust", "docs"],
							starred: true,
						},
					},
				},
			],
		]);
		expect(updateNodeMeta).not.toHaveBeenCalled();
		expect(
			invalidate.mock.calls.map(([filter]) =>
				(filter?.queryKey as string[]).slice(4),
			),
		).toEqual([
			["libraries", "tree", "library"],
			["libraries", "search"],
			["audit-events"],
		]);
		expect((await field("Notes")).value).toBe("");
		// A reload must not offer it again.
		await waitFor(() => expect(app.history.location.search).toBe(""));
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("sends no metadata when there is none, and the host as the title", async () => {
		const createNode = creates();
		await renderApp({ path: "/capture", client: { createNode } });
		fireEvent.input(await field("Address"), {
			target: { value: "www.example.org/page" },
		});
		fireEvent.click(await saveButton());
		await waitFor(() =>
			expect(createNode).toHaveBeenCalledWith({
				libraryId: "library",
				input: {
					parentId: "root",
					nodeType: "bookmark",
					title: "example.org",
					url: "https://www.example.org/page",
				},
			}),
		);
	});

	it("refuses what is not a web address before any request", async () => {
		const createNode = creates();
		const lookupNodesByUrl = vi.fn<Lookup>(async () => nothingFound);
		const app = await renderApp({
			path: `/capture?url=${encodeURIComponent("javascript:alert(1)")}`,
			client: { createNode, lookupNodesByUrl },
		});
		fireEvent.click(await saveButton());
		expect(await screen.findByText(/Enter a web address/)).toBeTruthy();
		expect(createNode).not.toHaveBeenCalled();
		expect(lookupNodesByUrl).not.toHaveBeenCalled();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("looks an address up once typing pauses and links to where it is", async () => {
		const lookupNodesByUrl = vi.fn<Lookup>(async () => ({
			...found,
			matches: [
				...found.matches,
				{
					libraryKind: "vault",
					node: bookmarkNode({ id: "secret", title: "Private" }),
					libraryName: "Vault",
					path: [],
				},
				{
					libraryKind: "normal",
					node: bookmarkNode({
						id: "removed",
						title: "Deleted",
						isDeleted: true,
					}),
					libraryName: "Daily",
					path: [],
				},
			],
		}));
		const app = await renderApp({
			path: "/capture",
			client: { lookupNodesByUrl },
		});
		const address = await field("Address");
		for (const value of ["example.com/g", "example.com/guide"]) {
			fireEvent.input(address, { target: { value } });
		}
		const link = await screen.findByRole("link", { name: "The guide" });
		expect(lookupNodesByUrl.mock.calls).toEqual([
			[{ url: "https://example.com/guide" }],
		]);
		expect(link.getAttribute("href")).toBe(
			"/libraries/library/rust?nodeId=book",
		);
		expect(screen.getByText("Already saved")).toBeTruthy();
		expect(screen.queryByText("Private")).toBeNull();
		expect(screen.queryByText("Deleted")).toBeNull();
		expect(screen.getByText(/Daily \/ Dev \/ Rust/)).toBeTruthy();
		// It informs; it does not stop anyone.
		expect((await saveButton()).disabled).toBe(false);

		fireEvent.input(address, { target: { value: "" } });
		await waitFor(() => expect(screen.queryByText("Already saved")).toBeNull());
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("keeps what is typed while a lookup is on its way, and survives its failure", async () => {
		let fail: (error: Error) => void = () => {};
		const app = await renderApp({
			path: "/capture?url=https%3A%2F%2Fslow.example%2F",
			client: {
				lookupNodesByUrl: () =>
					new Promise((_, reject) => {
						fail = reject;
					}),
			},
		});
		const title = await field("Title");
		fireEvent.input(title, { target: { value: "Slow" } });
		await saveButton();
		expect(title.value).toBe("Slow");
		fail(new Error("server is down"));
		expect(await screen.findByText(/You can save it anyway/)).toBeTruthy();
		expect(title.value).toBe("Slow");
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("takes no edits while saving, and gives the form back on failure", async () => {
		const saving = Promise.withResolvers<never>();
		const createNode = vi.fn(() => saving.promise);
		const app = await renderApp({
			path: "/capture?url=https%3A%2F%2Fa.example%2F&title=A",
			client: { createNode },
		});
		const title = await field("Title");
		fireEvent.click(await saveButton());
		await waitFor(() => expect(createNode).toHaveBeenCalledOnce());
		// Disabling the group is what disables every control in it.
		const group = title.closest("fieldset");
		await waitFor(() => expect(group?.disabled).toBe(true));
		for (const name of ["Address", "Folder", "Tags", "Notes"])
			expect(group?.contains(await field(name))).toBe(true);
		saving.reject(new Error("server is down"));
		await screen.findByText("server is down");
		await waitFor(() => expect(group?.disabled).toBe(false));
		expect(title.value).toBe("A");
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("keeps the form when saving fails", async () => {
		const app = await renderApp({
			path: "/capture?url=https%3A%2F%2Fa.example%2F&title=A",
			client: {
				createNode: async () => {
					throw new Error("server is down");
				},
			},
		});
		fireEvent.click(await saveButton());
		expect(await screen.findByText("The bookmark was not saved")).toBeTruthy();
		expect(screen.getByText("server is down")).toBeTruthy();
		expect((await field("Title")).value).toBe("A");
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("starts where something was last saved, and remembers the next place", async () => {
		const storageService = createMemoryStorageService();
		await storageService.local.setJson(APP_CORE_CAPTURE_TARGET_STORAGE_KEY, {
			libraryId: "second",
			folderId: "dev",
		});
		const createNode = creates();
		const getLibraryTree = vi.fn(async (libraryId: string) => ({
			library: { ...testLibrary, id: libraryId },
			nodes: libraryNodes,
		}));
		const app = await renderApp({
			path: "/capture?url=https%3A%2F%2Fa.example%2F",
			storageService,
			client: {
				createNode,
				getLibraryTree,
				listLibraries: async () => [
					testLibrary,
					{ ...testLibrary, id: "second", name: "Second" },
					{
						...testLibrary,
						id: "vault",
						name: "Secrets",
						kind: "vault" as const,
					},
				],
			},
		});
		await saveButton();
		expect(getLibraryTree.mock.calls).toEqual([["second"]]);
		expect((await field("Library")).value).toBe("second");
		expect((await field("Folder")).value).toBe("dev");
		expect(screen.queryByRole("option", { name: "Secrets" })).toBeNull();

		fireEvent.change(await field("Library"), { target: { value: "library" } });
		await waitFor(() =>
			expect(getLibraryTree).toHaveBeenLastCalledWith("library"),
		);
		await waitFor(async () =>
			expect((await field("Folder")).value).toBe("root"),
		);
		fireEvent.click(await saveButton());
		await waitFor(async () =>
			expect(
				await storageService.local.getJson(APP_CORE_CAPTURE_TARGET_STORAGE_KEY),
			).toEqual({ libraryId: "library", folderId: "root" }),
		);
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("falls back when the remembered place is gone or unreadable", async () => {
		const storageService = createMemoryStorageService();
		await storageService.local.setJson(APP_CORE_CAPTURE_TARGET_STORAGE_KEY, {
			libraryId: 7,
		});
		await renderApp({ path: "/capture", storageService });
		await saveButton();
		expect((await field("Library")).value).toBe("library");
		expect((await field("Folder")).value).toBe("root");
	});

	it("asks for a library when there is none", async () => {
		await renderApp({
			path: "/capture",
			client: { listLibraries: async () => [] },
		});
		expect(await screen.findByText("Create a library first")).toBeTruthy();
	});

	it("offers nothing about tabs where the host cannot read them", async () => {
		await renderApp({ path: "/capture" });
		await saveButton();
		expect(screen.queryByRole("button", { name: /tab/i })).toBeNull();
	});
});

describe("Capture route in a browser extension", () => {
	it("fills in the current tab", async () => {
		const app = await renderApp({ path: "/capture", tabCapture: fakeTabs() });
		await waitFor(async () =>
			expect((await field("Address")).value).toBe("https://tab.example/"),
		);
		expect((await field("Title")).value).toBe("The tab");
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("leaves alone what someone has started typing, until asked", async () => {
		let answer: (page: { url: string; title: string }) => void = () => {};
		await renderApp({
			path: "/capture",
			tabCapture: fakeTabs({
				getActiveTab: () =>
					new Promise((resolve) => {
						answer = resolve;
					}),
			}),
		});
		const address = await field("Address");
		fireEvent.input(address, { target: { value: "mine.example" } });
		answer({ url: "https://tab.example/", title: "The tab" });
		await saveButton();
		expect(address.value).toBe("mine.example");
		fireEvent.click(screen.getByRole("button", { name: "Use current tab" }));
		answer({ url: "https://tab.example/", title: "The tab" });
		await waitFor(() => expect(address.value).toBe("https://tab.example/"));
	});

	it("saves the chosen tabs into a new folder, skipping duplicates", async () => {
		const response: AppCoreBatchCreateNodesResponse = {
			folder: bookmarkNode({ id: "session", nodeType: "folder" }),
			created: [bookmarkNode({ id: "one" })],
			skippedDuplicates: 1,
		};
		const batchCreateNodes = vi.fn<BatchCreate>(async () => response);
		const app = await renderApp({
			path: "/capture",
			client: { batchCreateNodes },
			tabCapture: fakeTabs(),
		});
		await saveButton();
		fireEvent.click(screen.getByRole("button", { name: "Save open tabs" }));
		const dialog = within(
			await screen.findByRole("dialog", { name: "Save open tabs" }),
		);
		expect(await dialog.findByText("3 of 3 selected")).toBeTruthy();
		const boxes = dialog.getAllByRole<HTMLInputElement>("checkbox");
		expect(boxes).toHaveLength(4);
		expect(
			dialog.getByLabelText<HTMLInputElement>("Skip duplicates").checked,
		).toBe(true);
		fireEvent.click(boxes[1] as HTMLInputElement);
		expect(await dialog.findByText("2 of 3 selected")).toBeTruthy();
		fireEvent.change(dialog.getByLabelText("Folder"), {
			target: { value: "read" },
		});
		const folder = dialog.getByLabelText<HTMLInputElement>("New folder");
		expect(folder.value).toMatch(/^Session \d{4}-\d\d-\d\d$/);
		fireEvent.input(folder, { target: { value: " Trip " } });
		fireEvent.click(await dialog.findByRole("button", { name: "Save 2 tabs" }));
		await waitFor(() =>
			expect(screen.queryByText("2 of 3 selected")).toBeNull(),
		);
		expect(batchCreateNodes.mock.calls).toEqual([
			[
				{
					libraryId: "library",
					input: {
						parentId: "read",
						folderTitle: "Trip",
						skipDuplicateUrls: true,
						items: [
							{ title: "One", url: "https://one.example/" },
							{ title: "One again", url: "https://one.example/" },
						],
					},
				},
			],
		]);
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("saves straight into the folder without a title, and keeps a failure in place", async () => {
		const batchCreateNodes = vi.fn<BatchCreate>(async () => {
			throw new Error("library is full");
		});
		const app = await renderApp({
			path: "/capture",
			client: { batchCreateNodes },
			tabCapture: fakeTabs({
				listWindowTabs: async () => [
					{ url: "https://two.example/a", title: "" },
				],
			}),
		});
		await saveButton();
		fireEvent.click(screen.getByRole("button", { name: "Save open tabs" }));
		const dialog = within(
			await screen.findByRole("dialog", { name: "Save open tabs" }),
		);
		fireEvent.input(await dialog.findByLabelText("New folder"), {
			target: { value: "" },
		});
		fireEvent.click(dialog.getByLabelText("Skip duplicates"));
		fireEvent.click(dialog.getByRole("button", { name: "Select none" }));
		expect(await dialog.findByText("0 of 1 selected")).toBeTruthy();
		expect(
			dialog
				.getByRole("button", { name: "Save 0 tabs" })
				.hasAttribute("disabled"),
		).toBe(true);
		fireEvent.click(dialog.getByRole("button", { name: "Select all" }));
		fireEvent.click(await dialog.findByRole("button", { name: "Save 1 tab" }));
		expect(await dialog.findByText("library is full")).toBeTruthy();
		expect(batchCreateNodes).toHaveBeenCalledWith({
			libraryId: "library",
			input: {
				parentId: "root",
				skipDuplicateUrls: false,
				items: [{ title: "two.example", url: "https://two.example/a" }],
			},
		});
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("takes no more tabs than one request may carry", async () => {
		await renderApp({
			path: "/capture",
			tabCapture: fakeTabs({
				listWindowTabs: async () =>
					Array.from({ length: 201 }, (_, index) => ({
						url: `https://${index}.example/`,
						title: `Tab ${index}`,
					})),
			}),
		});
		await saveButton();
		fireEvent.click(screen.getByRole("button", { name: "Save open tabs" }));
		expect(await screen.findByText(/Up to 200 tabs/)).toBeTruthy();
		expect(
			screen
				.getByRole("button", { name: "Save 201 tabs" })
				.hasAttribute("disabled"),
		).toBe(true);
	});
});
