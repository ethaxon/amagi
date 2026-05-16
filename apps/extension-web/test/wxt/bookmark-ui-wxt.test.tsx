import { BookmarkManager } from "@ethaxon/amagi-bookmark-ui";
import { JSDOM } from "jsdom";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";

import {
	loadExtensionBookmarkTree,
	NativeBookmarkTransferPanel,
	requestDashboard,
	toNativeTransferErrorMessage,
} from "../../src/ui/options";
import {
	createPopupCreateBookmarkMutation,
	createPopupDeleteBookmarkMutation,
	createPopupMoveBookmarkMutation,
	createPopupRestoreBookmarkMutation,
	createPopupUpdateBookmarkMutation,
} from "../../src/ui/popup";
import { extensionShellRoutes } from "../../src/ui/routes";
import { extensionRuntimeEvents$ } from "../../src/ui/runtime-streams";
import { SidePanelApp } from "../../src/ui/sidepanel";

let mountedRoot: Root | null = null;
let dom: JSDOM | null = null;

describe("extension bookmark UI shell", () => {
	beforeEach(() => {
		fakeBrowser.reset();
		vi.restoreAllMocks();
	});

	afterEach(() => {
		mountedRoot?.unmount();
		mountedRoot = null;
		dom?.window.close();
		dom = null;
		vi.restoreAllMocks();
	});

	it("renders the shared bookmark tree in extension-panel read-only layout", () => {
		const markup = renderToStaticMarkup(
			<BookmarkManager
				layout="extension-panel"
				state="ready"
				readOnly
				tree={{
					library: {
						id: "library",
						kind: "normal",
						name: "Extension",
						currentRevisionClock: 0,
					},
					nodes: [
						{
							id: "root",
							libraryId: "library",
							parentId: null,
							nodeType: "folder",
							title: "Extension",
							sortKey: "root",
							isDeleted: false,
						},
					],
				}}
			/>,
		);

		expect(markup).toContain("amagi-bookmark-ui--extension-panel");
		expect(markup).toContain("Extension");
		expect(markup).not.toContain("Review delete");
	});

	it("keeps popup and options surfaces in the shared extension route model", () => {
		expect(extensionShellRoutes.map((route) => route.id)).toEqual([
			"libraries",
			"search",
			"sync",
			"transfers",
			"native-transfer",
			"settings",
		]);
		expect(
			extensionShellRoutes.find((route) => route.id === "native-transfer"),
		).toMatchObject({
			label: "Native",
		});
	});

	it("renders the side panel with the full options workspace", () => {
		const markup = renderToStaticMarkup(<SidePanelApp />);
		expect(markup).toContain("Amagi Extension Options");
		expect(markup).toContain("Extension settings");
		expect(markup).toContain("Native");
	});

	it("exposes an RxJS boundary for runtime events", () => {
		const events: string[] = [];
		const subscription = extensionRuntimeEvents$.subscribe((event) => {
			events.push(event.type);
		});
		extensionRuntimeEvents$.next({
			type: "manual-sync:failed",
			error: "network unavailable",
		});
		subscription.unsubscribe();
		expect(events).toEqual(["manual-sync:failed"]);
	});

	it("loads the first normal Dashboard bookmark tree with bearer auth", async () => {
		const calls: Array<{ url: string; authorization: string | null }> = [];
		const fetchImpl: typeof fetch = async (input, init) => {
			const url = String(input);
			calls.push({
				url,
				authorization: new Headers(init?.headers).get("authorization"),
			});
			if (url.endsWith("/api/v1/dashboard/libraries")) {
				return jsonResponse([
					{
						id: "library",
						kind: "normal",
						name: "Extension",
						currentRevisionClock: 1,
					},
				]);
			}
			return jsonResponse({
				library: {
					id: "library",
					kind: "normal",
					name: "Extension",
					currentRevisionClock: 1,
				},
				nodes: [
					{
						id: "root",
						libraryId: "library",
						parentId: null,
						nodeType: "folder",
						title: "Extension",
						sortKey: "root",
						isDeleted: false,
					},
				],
			});
		};

		const tree = await loadExtensionBookmarkTree(
			{
				apiBaseUrl: "http://127.0.0.1:7800",
				oidcSource: "default",
				devBearerToken: "",
			},
			"Bearer test-token",
			fetchImpl,
		);

		expect(tree?.library.id).toBe("library");
		expect(tree?.nodes[0]?.id).toBe("root");
		expect(calls).toEqual([
			{
				url: "http://127.0.0.1:7800/api/v1/dashboard/libraries",
				authorization: "Bearer test-token",
			},
			{
				url: "http://127.0.0.1:7800/api/v1/dashboard/libraries/library/tree",
				authorization: "Bearer test-token",
			},
		]);
	});

	it("maps popup cloud bookmark CRUD actions to Dashboard API requests", () => {
		expect(
			normalizeMutation(
				createPopupCreateBookmarkMutation("library", {
					parentId: "root",
					nodeType: "bookmark",
					title: "Created from popup",
					url: "https://created.example",
				}),
			),
		).toEqual({
			method: "POST",
			path: "/api/v1/dashboard/libraries/library/nodes",
			body: {
				parentId: "root",
				nodeType: "bookmark",
				title: "Created from popup",
				url: "https://created.example",
			},
		});
		expect(
			normalizeMutation(
				createPopupUpdateBookmarkMutation("node", {
					title: "Updated",
					sortKey: "updated",
					url: "https://updated.example",
				}),
			),
		).toMatchObject({
			method: "PATCH",
			path: "/api/v1/dashboard/nodes/node",
		});
		expect(
			normalizeMutation(
				createPopupMoveBookmarkMutation("node", {
					parentId: "root",
					sortKey: "moved",
				}),
			),
		).toMatchObject({
			method: "POST",
			path: "/api/v1/dashboard/nodes/node/move",
		});
		expect(
			normalizeMutation(createPopupDeleteBookmarkMutation("node", true)),
		).toEqual({
			method: "POST",
			path: "/api/v1/dashboard/nodes/node/delete",
			body: { recursive: true },
		});
		expect(
			normalizeMutation(createPopupRestoreBookmarkMutation("node")),
		).toEqual({
			method: "POST",
			path: "/api/v1/dashboard/nodes/node/restore",
			body: {},
		});
	});

	it("sends HTML export request payloads from options helpers", async () => {
		const calls: Array<{ url: string; method?: string; body?: unknown }> = [];
		const fetchImpl: typeof fetch = async (input, init) => {
			calls.push({
				url: String(input),
				method: init?.method,
				body: init?.body ? JSON.parse(String(init.body)) : undefined,
			});
			return jsonResponse({
				filename: "amagi-bookmarks.html",
				contentType: "text/html; charset=utf-8",
				html: "<DL><p></DL><p>",
				summary: {
					foldersExported: 0,
					bookmarksExported: 0,
					separatorsExported: 0,
					excludedSubtrees: 0,
				},
			});
		};

		await requestDashboard(
			{
				apiBaseUrl: "http://127.0.0.1:7800",
				oidcSource: "default",
				devBearerToken: "",
			},
			"Bearer test-token",
			"/api/v1/dashboard/libraries/library/exports/html",
			fetchImpl,
			{
				method: "POST",
				body: JSON.stringify({
					rootNodeId: "root",
					mode: "merge_export",
					excludeNodeIds: [],
					excludePaths: ["Archive"],
					excludeTitles: ["Skip"],
				}),
			},
		);

		expect(calls).toEqual([
			{
				url: "http://127.0.0.1:7800/api/v1/dashboard/libraries/library/exports/html",
				method: "POST",
				body: {
					rootNodeId: "root",
					mode: "merge_export",
					excludeNodeIds: [],
					excludePaths: ["Archive"],
					excludeTitles: ["Skip"],
				},
			},
		]);
	});

	it("sends popup cloud bookmark CRUD requests through Dashboard API mutations", async () => {
		const calls: Array<{ url: string; method?: string; body?: unknown }> = [];
		const fetchImpl: typeof fetch = async (input, init) => {
			calls.push({
				url: String(input),
				method: init?.method,
				body: init?.body ? JSON.parse(String(init.body)) : undefined,
			});
			return jsonResponse({
				id: "bookmark",
				libraryId: "library",
				parentId: "root",
				nodeType: "bookmark",
				title: "Example",
				sortKey: "a",
				url: "https://example.com",
				urlNormalized: "https://example.com",
				isDeleted: false,
			});
		};
		const config = {
			apiBaseUrl: "http://127.0.0.1:7800",
			oidcSource: "default",
			devBearerToken: "",
		};
		const mutations = [
			createPopupCreateBookmarkMutation("library", {
				parentId: "root",
				nodeType: "bookmark",
				title: "Example",
				url: "https://example.com",
			}),
			createPopupUpdateBookmarkMutation("bookmark", {
				title: "Updated",
			}),
			createPopupMoveBookmarkMutation("bookmark", {
				parentId: "folder",
				sortKey: "b",
			}),
			createPopupDeleteBookmarkMutation("bookmark", true),
			createPopupRestoreBookmarkMutation("bookmark"),
		];

		for (const mutation of mutations) {
			await requestDashboard(
				config,
				"Bearer test-token",
				mutation.path,
				fetchImpl,
				mutation.init,
			);
		}

		expect(calls).toEqual([
			{
				url: "http://127.0.0.1:7800/api/v1/dashboard/libraries/library/nodes",
				method: "POST",
				body: {
					parentId: "root",
					nodeType: "bookmark",
					title: "Example",
					url: "https://example.com",
				},
			},
			{
				url: "http://127.0.0.1:7800/api/v1/dashboard/nodes/bookmark",
				method: "PATCH",
				body: { title: "Updated" },
			},
			{
				url: "http://127.0.0.1:7800/api/v1/dashboard/nodes/bookmark/move",
				method: "POST",
				body: { parentId: "folder", sortKey: "b" },
			},
			{
				url: "http://127.0.0.1:7800/api/v1/dashboard/nodes/bookmark/delete",
				method: "POST",
				body: { recursive: true },
			},
			{
				url: "http://127.0.0.1:7800/api/v1/dashboard/nodes/bookmark/restore",
				method: "POST",
				body: {},
			},
		]);
	});

	it("renders native transfer controls and keeps extension tree CRUD read-only", () => {
		const markup = renderToStaticMarkup(
			<NativeBookmarkTransferPanel
				browserTargetState="ready"
				browserTargetMessage="Loaded 2 native browser bookmark target(s)."
				browserTargets={[
					{
						id: "toolbar",
						parentId: "root",
						title: "Bookmarks Toolbar",
						rootKind: "toolbar",
						path: "Bookmarks Toolbar",
						canReadChildren: true,
						canWriteChildren: true,
					},
					{
						id: "mobile",
						parentId: "root",
						title: "Mobile Bookmarks",
						rootKind: "mobile",
						path: "Mobile Bookmarks",
						canReadChildren: true,
						canWriteChildren: true,
					},
				]}
				tree={tree}
			/>,
		);

		expect(markup).toContain("Native bookmark transfer");
		expect(markup).toContain("Browser -&gt; amagi");
		expect(markup).toContain("Amagi -&gt; browser");
		expect(markup).toContain("Browser source folder");
		expect(markup).toContain("Browser target folder");
		expect(markup).toContain('role="combobox"');
		expect(markup).not.toContain("Review delete");
	});

	it("shows typed native bookmark API errors", () => {
		const markup = renderToStaticMarkup(
			<NativeBookmarkTransferPanel
				browserTargetState="error"
				browserTargetMessage="bookmarks_api_unavailable: browser.bookmarks API is unavailable"
				browserTargets={[]}
				tree={tree}
			/>,
		);

		expect(markup).toContain("bookmarks_api_unavailable");
		expect(
			toNativeTransferErrorMessage({
				code: "bookmarks_api_unavailable",
				message: "browser.bookmarks API is unavailable",
			}),
		).toBe("bookmarks_api_unavailable: browser.bookmarks API is unavailable");
	});

	it("previews and applies Browser to amagi through explicit two-step controls", async () => {
		const onPreviewBrowserToAmagi = vi.fn(async () => ({
			previewId: "preview-1",
			libraryId: "library",
			targetParentId: "root",
			mode: "merge_import" as const,
			expiresAt: "2026-05-19T00:00:00Z",
			summary: emptyTransferSummary(),
		}));
		const onApplyBrowserToAmagi = vi.fn(async () => ({
			library: tree.library,
			nodes: tree.nodes,
			summary: emptyTransferSummary(),
		}));
		const container = await renderInteractive(
			<NativeBookmarkTransferPanel
				browserTargetState="ready"
				browserTargetMessage="Loaded native folders."
				browserTargets={[browserTarget("toolbar")]}
				tree={tree}
				onPreviewBrowserToAmagi={onPreviewBrowserToAmagi}
				onApplyBrowserToAmagi={onApplyBrowserToAmagi}
			/>,
		);

		await clickButton(container, "Preview transfer");
		expect(onPreviewBrowserToAmagi).toHaveBeenCalledWith(
			expect.objectContaining({
				browserSourceId: "toolbar",
				targetParentId: "root",
				mode: "merge_import",
			}),
		);
		expect(container.textContent).toContain(
			"Browser to amagi preview is ready.",
		);

		await clickButton(container, "Apply transfer");
		expect(onApplyBrowserToAmagi).toHaveBeenCalledWith("preview-1");
		expect(container.textContent).toContain(
			"Browser to amagi transfer applied.",
		);
	});

	it("auto-selects native transfer selectors after async targets and tree load", async () => {
		const onPreviewBrowserToAmagi = vi.fn(async () => ({
			previewId: "preview-1",
			libraryId: "library",
			targetParentId: "root",
			mode: "merge_import" as const,
			expiresAt: "2026-05-19T00:00:00Z",
			summary: emptyTransferSummary(),
		}));
		const pending = {
			mode: "merge_export" as const,
			target: browserTarget("toolbar"),
			selector: {
				libraryId: "library",
				rootNodeId: "root",
				browserFolderId: "toolbar",
				excludeNodeIds: [],
				excludePaths: [],
				excludeTitles: [],
			},
			nodes: [],
			summary: emptyTransferSummary(),
		};
		const onPreviewAmagiToBrowser = vi.fn(async () => pending);
		const container = await renderInteractive(
			<NativeBookmarkTransferPanel
				browserTargetState="loading"
				browserTargetMessage="Loading native folders..."
				browserTargets={[]}
				tree={null}
				onPreviewBrowserToAmagi={onPreviewBrowserToAmagi}
				onPreviewAmagiToBrowser={onPreviewAmagiToBrowser}
			/>,
		);
		expect(getButton(container, "Preview transfer").disabled).toBe(true);
		expect(getButton(container, "Preview transfer", 1).disabled).toBe(true);

		await rerenderInteractive(
			<NativeBookmarkTransferPanel
				browserTargetState="ready"
				browserTargetMessage="Loaded native folders."
				browserTargets={[browserTarget("toolbar")]}
				tree={tree}
				onPreviewBrowserToAmagi={onPreviewBrowserToAmagi}
				onPreviewAmagiToBrowser={onPreviewAmagiToBrowser}
			/>,
		);

		expect(getButton(container, "Preview transfer").disabled).toBe(false);
		expect(getButton(container, "Preview transfer", 1).disabled).toBe(false);

		await clickButton(container, "Preview transfer");
		expect(onPreviewBrowserToAmagi).toHaveBeenCalledWith(
			expect.objectContaining({
				browserSourceId: "toolbar",
				targetParentId: "root",
			}),
		);

		await clickButton(container, "Preview transfer", 1);
		expect(onPreviewAmagiToBrowser).toHaveBeenCalledWith(
			expect.objectContaining({
				rootNodeId: "root",
				browserTargetId: "toolbar",
			}),
		);
	});

	it("previews and applies Amagi to browser with fake summary output", async () => {
		const pending = {
			mode: "overwrite_export" as const,
			target: browserTarget("toolbar"),
			selector: {
				libraryId: "library",
				rootNodeId: "root",
				browserFolderId: "toolbar",
				excludeNodeIds: [],
				excludePaths: [],
				excludeTitles: [],
			},
			nodes: [],
			summary: {
				...emptyTransferSummary(),
				nodesDeleted: 2,
			},
		};
		const onPreviewAmagiToBrowser = vi.fn(async () => pending);
		const onApplyAmagiToBrowser = vi.fn(async () => ({
			...emptyTransferSummary(),
			nodesDeleted: 2,
		}));
		const container = await renderInteractive(
			<NativeBookmarkTransferPanel
				browserTargetState="ready"
				browserTargetMessage="Loaded native folders."
				browserTargets={[browserTarget("toolbar")]}
				tree={tree}
				onPreviewAmagiToBrowser={onPreviewAmagiToBrowser}
				onApplyAmagiToBrowser={onApplyAmagiToBrowser}
			/>,
		);

		await clickButton(container, "Preview transfer", 1);
		expect(onPreviewAmagiToBrowser).toHaveBeenCalledWith(
			expect.objectContaining({
				rootNodeId: "root",
				browserTargetId: "toolbar",
				mode: "merge_export",
			}),
		);
		expect(container.textContent).toContain("Nodes deleted: 2");

		await clickButton(container, "Apply transfer", 1);
		expect(onApplyAmagiToBrowser).toHaveBeenCalledWith(pending);
		expect(container.textContent).toContain(
			"Amagi to browser transfer applied.",
		);
	});

	it("surfaces Dashboard structured errors from requestDashboard", async () => {
		await expect(
			requestDashboard(
				{
					apiBaseUrl: "http://127.0.0.1:7800",
					oidcSource: "default",
					devBearerToken: "",
				},
				"Bearer test-token",
				"/api/v1/dashboard/libraries/library/imports/html/preview",
				async () =>
					new Response(
						JSON.stringify({
							code: "html_import_preview_expired",
							message: "preview expired",
							source: null,
						}),
						{ status: 409 },
					),
				{ method: "POST" },
			),
		).rejects.toMatchObject({
			code: "html_import_preview_expired",
			message: "preview expired",
		});
	});
});

function jsonResponse(value: unknown): Response {
	return new Response(JSON.stringify(value), {
		status: 200,
		headers: { "content-type": "application/json" },
	});
}

const tree = {
	library: {
		id: "library",
		kind: "normal",
		name: "Extension",
		currentRevisionClock: 1,
	},
	nodes: [
		{
			id: "root",
			libraryId: "library",
			parentId: null,
			nodeType: "folder" as const,
			title: "Extension",
			sortKey: "root",
			isDeleted: false,
		},
		{
			id: "bookmark",
			libraryId: "library",
			parentId: "root",
			nodeType: "bookmark" as const,
			title: "Example",
			sortKey: "a",
			url: "https://example.com",
			isDeleted: false,
		},
	],
};

function browserTarget(id: string) {
	return {
		id,
		parentId: "root",
		title: "Bookmarks Toolbar",
		rootKind: "toolbar" as const,
		path: "Bookmarks Toolbar",
		canReadChildren: true,
		canWriteChildren: true,
	};
}

function emptyTransferSummary() {
	return {
		foldersCreated: 0,
		bookmarksCreated: 0,
		nodesUpdated: 0,
		nodesDeleted: 0,
		nodesSkipped: 0,
		duplicatesMerged: 0,
		excludedSubtrees: 0,
		warnings: [],
	};
}

function normalizeMutation(input: { init: RequestInit; path: string }) {
	return {
		path: input.path,
		method: input.init.method,
		body: input.init.body ? JSON.parse(String(input.init.body)) : undefined,
	};
}

async function renderInteractive(element: ReactElement) {
	dom = new JSDOM(
		'<!doctype html><html><body><div id="root"></div></body></html>',
	);
	globalThis.window = dom.window as unknown as Window & typeof globalThis;
	globalThis.document = dom.window.document;
	globalThis.Event = dom.window.Event;
	globalThis.MouseEvent = dom.window.MouseEvent;
	Object.defineProperty(globalThis, "navigator", {
		value: dom.window.navigator,
		configurable: true,
	});
	const container = dom.window.document.getElementById("root");
	if (!container) {
		throw new Error("test root missing");
	}
	await act(async () => {
		mountedRoot = createRoot(container);
		mountedRoot.render(element);
	});
	return container;
}

async function rerenderInteractive(element: ReactElement) {
	if (!mountedRoot) {
		throw new Error("test root missing");
	}
	await act(async () => {
		mountedRoot?.render(element);
	});
}

function getButton(
	container: Element,
	name: string,
	index = 0,
): HTMLButtonElement {
	if (!dom) {
		throw new Error("test DOM missing");
	}
	const button = [...container.querySelectorAll("button")].filter(
		(candidate) => candidate.textContent === name,
	)[index];
	if (!(button instanceof dom.window.HTMLButtonElement)) {
		throw new Error(`button ${name} not found`);
	}
	return button;
}

async function clickButton(container: Element, name: string, index = 0) {
	if (!dom) {
		throw new Error("test DOM missing");
	}
	const button = getButton(container, name, index);
	await act(async () => {
		button.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
	});
}
