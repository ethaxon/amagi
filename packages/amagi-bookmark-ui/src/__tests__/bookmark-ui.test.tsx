import { JSDOM } from "jsdom";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AmagiAppShellRoute } from "../AppShell";
import { AmagiAppShell } from "../AppShell";
import {
	BookmarkManager,
	buildCreateNodeDraft,
	buildDeleteRequest,
	buildHtmlExportInput,
	buildHtmlImportPreviewInput,
	buildMoveNodeDraft,
	buildUpdateNodeDraft,
	toBookmarkTreeItems,
	toTransferErrorMessage,
} from "../BookmarkManager";
import type { BookmarkTreeViewModel } from "../types";

const tree: BookmarkTreeViewModel = {
	library: {
		id: "library-1",
		kind: "normal",
		name: "Default",
		currentRevisionClock: 3,
	},
	nodes: [
		{
			id: "root",
			libraryId: "library-1",
			parentId: null,
			nodeType: "folder",
			title: "Default",
			sortKey: "root",
			isDeleted: false,
		},
		{
			id: "folder",
			libraryId: "library-1",
			parentId: "root",
			nodeType: "folder",
			title: "Work",
			sortKey: "a",
			isDeleted: false,
		},
		{
			id: "bookmark",
			libraryId: "library-1",
			parentId: "folder",
			nodeType: "bookmark",
			title: "Example",
			sortKey: "b",
			url: "https://example.com",
			isDeleted: false,
		},
	],
};

const shellRoutes: AmagiAppShellRoute[] = [
	{
		id: "libraries",
		label: "Libraries",
		icon: "libraries",
		description: "Bookmark tree",
	},
	{
		id: "settings",
		label: "Settings",
		icon: "settings",
	},
];

let mountedRoot: Root | null = null;
let dom: JSDOM | null = null;

afterEach(() => {
	if (mountedRoot) {
		act(() => mountedRoot?.unmount());
		mountedRoot = null;
	}
	dom?.window.close();
	dom = null;
	vi.restoreAllMocks();
});

describe("BookmarkManager", () => {
	it("renders the shared app shell in wide and compact modes", () => {
		const wideMarkup = renderToStaticMarkup(
			<AmagiAppShell
				activeRouteId="libraries"
				routes={shellRoutes}
				title="Dashboard"
				variant="wide"
			>
				<section>Library content</section>
			</AmagiAppShell>,
		);
		expect(wideMarkup).toContain("amagi-app-shell--wide");
		expect(wideMarkup).toContain("Libraries");
		expect(wideMarkup).toContain("Library content");

		const compactMarkup = renderToStaticMarkup(
			<AmagiAppShell
				activeRouteId="settings"
				routes={shellRoutes}
				title="Popup"
				variant="compact"
			>
				<section>Settings content</section>
			</AmagiAppShell>,
		);
		expect(compactMarkup).toContain("amagi-app-shell--compact");
		expect(compactMarkup).toContain("Settings content");
	});

	it("renders loading, empty, error, and populated states", () => {
		expect(renderToStaticMarkup(<BookmarkManager state="loading" />)).toContain(
			"Loading bookmarks",
		);
		expect(renderToStaticMarkup(<BookmarkManager state="empty" />)).toContain(
			"No bookmark library",
		);
		expect(
			renderToStaticMarkup(
				<BookmarkManager state="error" errorMessage="No session" />,
			),
		).toContain("No session");
		expect(
			renderToStaticMarkup(
				<BookmarkManager state="ready" tree={tree} selectedNodeId="bookmark" />,
			),
		).toContain("Example");
	});

	it("renders extension panel and mobile layout class names", () => {
		expect(
			renderToStaticMarkup(
				<BookmarkManager state="ready" tree={tree} layout="extension-panel" />,
			),
		).toContain("amagi-bookmark-ui--extension-panel");
		expect(
			renderToStaticMarkup(
				<BookmarkManager state="ready" tree={tree} layout="mobile" />,
			),
		).toContain("amagi-bookmark-ui--mobile");
	});

	it("hides mutation controls in read-only extension layout", () => {
		const markup = renderToStaticMarkup(
			<BookmarkManager
				state="ready"
				tree={tree}
				layout="extension-panel"
				readOnly
			/>,
		);
		expect(markup).toContain("amagi-bookmark-ui--extension-panel");
		expect(markup).not.toContain("Review delete");
		expect(markup).not.toContain("Create");
	});

	it("orders tree items and builds callback payloads", () => {
		const items = toBookmarkTreeItems(tree);
		expect(items[0]?.children[0]?.node.id).toBe("folder");
		expect(
			buildCreateNodeDraft("root", "bookmark", "  Docs  ", " https://a.test "),
		).toEqual({
			parentId: "root",
			nodeType: "bookmark",
			title: "Docs",
			url: "https://a.test",
			sortKey: "manual",
		});

		const formData = new FormData();
		formData.set("title", "Renamed");
		formData.set("url", "https://renamed.test");
		formData.set("sortKey", "z");
		expect(buildUpdateNodeDraft(tree.nodes[2]!, formData)).toEqual({
			title: "Renamed",
			url: "https://renamed.test",
			sortKey: "z",
		});

		const moveData = new FormData();
		moveData.set("parentId", "folder");
		moveData.set("moveSortKey", "c");
		expect(buildMoveNodeDraft(moveData)).toEqual({
			parentId: "folder",
			sortKey: "c",
		});
		expect(buildDeleteRequest(tree.nodes[1]!, "single")).toEqual({
			nodeId: "folder",
			recursive: false,
		});
		expect(buildDeleteRequest(tree.nodes[1]!, "recursive")).toEqual({
			nodeId: "folder",
			recursive: true,
		});
		expect(
			buildHtmlImportPreviewInput({
				targetParentId: "root",
				mode: "merge_import",
				html: "<DL><p></DL><p>",
				excludePaths: "Bookmarks Bar\nOther",
				excludeTitles: "Skip,Archive",
			}),
		).toMatchObject({
			targetParentId: "root",
			mode: "merge_import",
			excludePaths: ["Bookmarks Bar", "Other"],
			excludeTitles: ["Skip", "Archive"],
		});
		expect(
			buildHtmlExportInput({
				rootNodeId: "root",
				mode: "merge_export",
				excludePaths: "Work",
			}),
		).toEqual({
			rootNodeId: "root",
			mode: "merge_export",
			excludeNodeIds: [],
			excludePaths: ["Work"],
			excludeTitles: [],
		});
	});

	it("renders shared HTML transfer controls when callbacks are available", () => {
		const markup = renderToStaticMarkup(
			<BookmarkManager
				state="ready"
				tree={tree}
				onPreviewHtmlImport={() => {
					throw new Error("not called during static render");
				}}
				onExportHtml={() => {
					throw new Error("not called during static render");
				}}
			/>,
		);
		expect(markup).toContain("HTML transfer");
		expect(markup).toContain("Preview import");
		expect(markup).toContain("Export HTML");
	});

	it("shows loading and error states when HTML preview fails", async () => {
		const deferred = createDeferred<never>();
		const onPreviewHtmlImport = vi.fn(() => deferred.promise);
		const container = await renderInteractive(
			<BookmarkManager
				state="ready"
				tree={tree}
				onPreviewHtmlImport={onPreviewHtmlImport}
			/>,
		);

		const fileInput =
			container.querySelector<HTMLInputElement>('input[type="file"]');
		if (!fileInput) {
			throw new Error("file input not rendered");
		}
		Object.defineProperty(fileInput, "files", {
			value: [
				{
					name: "bookmarks.html",
					text: async () =>
						'<DL><p><DT><A HREF="https://example.com">Example</A></DL><p>',
				},
			],
			configurable: true,
		});
		await act(async () => {
			fileInput.dispatchEvent(
				new dom!.window.Event("change", { bubbles: true }),
			);
		});

		const previewButton = getButton(container, "Preview import");
		await act(async () => {
			previewButton.dispatchEvent(
				new dom!.window.MouseEvent("click", { bubbles: true }),
			);
		});
		expect(onPreviewHtmlImport).toHaveBeenCalledWith(
			expect.objectContaining({
				filename: "bookmarks.html",
				html: expect.stringContaining("https://example.com"),
				mode: "merge_import",
				targetParentId: "root",
			}),
		);
		expect(getButton(container, "Previewing...").disabled).toBe(true);

		await act(async () => {
			deferred.reject({
				code: "html_import_parse_failed",
				message: "invalid bookmark html",
			});
		});
		expect(container.textContent).toContain(
			"html_import_parse_failed: invalid bookmark html",
		);
		expect(getButton(container, "Preview import").disabled).toBe(false);
	});

	it("normalizes transfer callback errors for panel display", () => {
		expect(
			toTransferErrorMessage({
				code: "html_import_preview_expired",
				message: "preview expired",
			}),
		).toBe("html_import_preview_expired: preview expired");
		expect(toTransferErrorMessage(new Error("network failed"))).toBe(
			"network failed",
		);
	});
});

async function renderInteractive(element: ReactElement) {
	dom = new JSDOM(
		'<!doctype html><html><body><div id="root"></div></body></html>',
		{
			url: "http://127.0.0.1:4174",
		},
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

function getButton(container: Element, name: string): HTMLButtonElement {
	const button = [...container.querySelectorAll("button")].find(
		(candidate) => candidate.textContent === name,
	);
	if (!(button instanceof dom!.window.HTMLButtonElement)) {
		throw new Error(`button ${name} not found`);
	}
	return button as HTMLButtonElement;
}

function createDeferred<T>() {
	let resolve!: (value: T | PromiseLike<T>) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((nextResolve, nextReject) => {
		resolve = nextResolve;
		reject = nextReject;
	});
	return { promise, resolve, reject };
}
