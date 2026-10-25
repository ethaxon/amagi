// @vitest-environment happy-dom

import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppCoreApi, AppCoreBatchNodesInput } from "../api-client";
import {
	LibrariesWorkspace,
	type LibrariesWorkspaceProps,
} from "../routes/_app/libraries/-libraries-workspace";
import { BookmarkTree } from "../routes/_app/libraries/-tree-model";
import { renderApp, testLibrary } from "../testing/app.fixture";
import { bookmarkNode, libraryNodes } from "../testing/bookmark.fixture";

const { toastMock } = vi.hoisted(() => ({
	toastMock: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("solid-sonner", () => ({
	toast: toastMock,
	Toaster: () => null,
}));

const meta = (tags: string[], starred = false) => ({
	description: null,
	tags,
	starred,
	readingState: null,
});

const nodes = [
	...libraryNodes,
	...["a", "b", "c", "d"].map((id) =>
		bookmarkNode({
			id,
			parentId: "dev",
			title: `Page ${id}`,
			url: `https://${id}.example/`,
			sortKey: `n${id}`,
			meta: meta(id === "a" ? ["rust", "old"] : ["rust"]),
		}),
	),
	bookmarkNode({
		id: "attic",
		parentId: "dev",
		nodeType: "folder",
		title: "Attic",
		sortKey: "z",
		isDeleted: true,
	}),
	bookmarkNode({
		id: "attic-page",
		parentId: "attic",
		title: "Attic page",
		isDeleted: true,
	}),
];
const tree = new BookmarkTree(nodes);

const box = (name: string) =>
	screen.findByRole<HTMLInputElement>("checkbox", { name });
const button = (name: string) =>
	screen.findByRole<HTMLButtonElement>("button", { name });
const check = async (name: string, shiftKey = false) =>
	fireEvent.click(await box(name), { shiftKey });

function renderWorkspace(overrides: Partial<LibrariesWorkspaceProps> = {}) {
	const handlers = {
		onOpenFolder: vi.fn(),
		onSelectNode: vi.fn(),
		onShowDeletedChange: vi.fn(),
		onStarredOnlyChange: vi.fn(),
		onCreateNode: vi.fn(async () => true),
		onSaveNode: vi.fn(),
		onMoveNode: vi.fn(),
		onDeleteNode: vi.fn(),
		onRestoreNode: vi.fn(),
		onBatch: vi.fn<LibrariesWorkspaceProps["onBatch"]>(async () => {}),
	};
	const [folderId, setFolderId] = createSignal("dev");
	render(() => (
		<LibrariesWorkspace
			busy={false}
			inVault={false}
			enrichingNodeId={null}
			onEnrichNode={vi.fn()}
			folderId={folderId()}
			selectedNodeId={null}
			showDeleted={false}
			starredOnly={false}
			tree={tree}
			{...handlers}
			{...overrides}
		/>
	));
	return { ...handlers, setFolderId };
}

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

describe("Selecting several items", () => {
	it("toggles, extends with Shift, and clears", async () => {
		renderWorkspace();
		expect(screen.queryByRole("toolbar")).toBeNull();
		await check("Select Page a");
		expect(await screen.findByText("1 selected")).toBeTruthy();
		await check("Select Page c", true);
		expect(await screen.findByText("3 selected")).toBeTruthy();
		expect((await box("Select Page b")).checked).toBe(true);
		expect((await box("Select Page d")).checked).toBe(false);
		// Unchecking with Shift removes a range the same way.
		await check("Select Page b", true);
		expect(await screen.findByText("1 selected")).toBeTruthy();
		expect((await box("Select Page a")).checked).toBe(true);
		fireEvent.click(await button("Clear selection"));
		await vi.waitFor(() => expect(screen.queryByRole("toolbar")).toBeNull());
		expect((await box("Select Page a")).checked).toBe(false);
	});

	it("selects the whole list, shows a mixed state, and clears with Escape", async () => {
		renderWorkspace();
		const all = await box("Select all in this folder");
		fireEvent.click(all);
		expect(await screen.findByText("5 selected")).toBeTruthy();
		expect(all.checked).toBe(true);
		expect(all.indeterminate).toBe(false);
		await check("Select Rust");
		expect(await screen.findByText("4 selected")).toBeTruthy();
		expect(all.indeterminate).toBe(true);
		fireEvent.keyDown(await box("Select Rust"), { key: "Escape" });
		await vi.waitFor(() => expect(screen.queryByRole("toolbar")).toBeNull());
		expect(all.indeterminate).toBe(false);
	});

	it("starts over in another folder", async () => {
		const { setFolderId } = renderWorkspace();
		await check("Select Page a");
		await screen.findByText("1 selected");
		setFolderId("root");
		await vi.waitFor(() => expect(screen.queryByRole("toolbar")).toBeNull());
		setFolderId("dev");
		expect((await box("Select Page a")).checked).toBe(false);
	});

	it("tags and stars bookmarks only, and says so", async () => {
		const handlers = renderWorkspace();
		await check("Select Rust");
		await check("Select Page a");
		expect(
			await screen.findByText("Tags and stars apply to bookmarks only."),
		).toBeTruthy();
		expect((await button("Tags")).disabled).toBe(true);
		expect((await button("Star")).disabled).toBe(true);
		expect((await button("Unstar")).disabled).toBe(true);
		expect((await button("Move")).disabled).toBe(false);
		expect((await button("Delete")).disabled).toBe(false);
		await check("Select Rust");
		await vi.waitFor(async () =>
			expect((await button("Star")).disabled).toBe(false),
		);
		expect(screen.queryByText(/bookmarks only/)).toBeNull();
		fireEvent.click(await button("Star"));
		await vi.waitFor(() =>
			expect(handlers.onBatch).toHaveBeenCalledWith(["a"], {
				type: "set_starred",
				starred: true,
			}),
		);
		await vi.waitFor(() => expect(screen.queryByRole("toolbar")).toBeNull());
	});

	it("keeps deleted and current items apart", async () => {
		renderWorkspace({ showDeleted: true });
		await check("Select Page a");
		await check("Select Old wiki");
		expect(await screen.findByText(/cannot be changed together/)).toBeTruthy();
		expect((await button("Move")).disabled).toBe(true);
		expect((await button("Delete")).disabled).toBe(true);
	});

	it("refuses more than one request can carry", async () => {
		renderWorkspace({
			tree: new BookmarkTree([
				...libraryNodes,
				...Array.from({ length: 201 }, (_, index) =>
					bookmarkNode({ id: `many-${index}`, parentId: "dev" }),
				),
			]),
		});
		fireEvent.click(await box("Select all in this folder"));
		expect(
			await screen.findByText("Select at most 200 items at a time."),
		).toBeTruthy();
		expect((await button("Move")).disabled).toBe(true);
	});

	it("moves anywhere but the same folder or into what is moving", async () => {
		const handlers = renderWorkspace();
		await check("Select Rust");
		await check("Select Page a");
		fireEvent.click(await button("Move"));
		const target = await screen.findByLabelText<HTMLSelectElement>("Folder");
		expect([...target.options].map((option) => option.value)).toEqual([
			"root",
			"read",
		]);
		fireEvent.change(target, { target: { value: "read" } });
		fireEvent.click(await button("Move here"));
		await vi.waitFor(() =>
			expect(handlers.onBatch).toHaveBeenCalledWith(["rust", "a"], {
				type: "move",
				parentId: "read",
			}),
		);
	});

	it("adds typed tags and removes tags in use", async () => {
		const handlers = renderWorkspace();
		await check("Select Page a");
		await check("Select Page b");
		fireEvent.click(await button("Tags"));
		fireEvent.click(await button("Add tags"));
		expect(await screen.findByText("Choose at least one tag.")).toBeTruthy();
		fireEvent.input(await screen.findByLabelText("Tags to add"), {
			target: { value: "Reading, RUST," },
		});
		await screen.findByText("reading");
		fireEvent.click(await button("Add tags"));
		await vi.waitFor(() =>
			expect(handlers.onBatch).toHaveBeenCalledWith(["a", "b"], {
				type: "add_tags",
				tags: ["reading", "rust"],
			}),
		);

		await check("Select Page a");
		await check("Select Page b");
		fireEvent.click(await button("Tags"));
		fireEvent.click(await screen.findByRole("radio", { name: "Remove" }));
		fireEvent.click(await box("old"));
		fireEvent.click(await button("Remove tags"));
		await vi.waitFor(() =>
			expect(handlers.onBatch).toHaveBeenLastCalledWith(["a", "b"], {
				type: "remove_tags",
				tags: ["old"],
			}),
		);
	});

	it("deletes only after confirming, with folder contents counted", async () => {
		const handlers = renderWorkspace();
		await check("Select Rust");
		await check("Select Page a");
		fireEvent.click(await button("Delete"));
		const dialog = await screen.findByRole("dialog");
		expect(dialog.textContent).toContain("3 items in all");
		expect(handlers.onBatch).not.toHaveBeenCalled();
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Delete 2 items" }),
		);
		await vi.waitFor(() =>
			expect(handlers.onBatch).toHaveBeenCalledWith(["rust", "a"], {
				type: "delete",
				recursive: true,
			}),
		);
	});

	it("restores deleted folders with or without their contents", async () => {
		const handlers = renderWorkspace({ showDeleted: true });
		await check("Select Old wiki");
		fireEvent.click(await button("Restore"));
		await vi.waitFor(() =>
			expect(handlers.onBatch).toHaveBeenCalledWith(["gone"], {
				type: "restore",
				recursive: false,
			}),
		);
		await check("Select Attic");
		fireEvent.click(await button("Restore"));
		fireEvent.click(await button("Restore with contents"));
		await vi.waitFor(() =>
			expect(handlers.onBatch).toHaveBeenLastCalledWith(["attic"], {
				type: "restore",
				recursive: true,
			}),
		);
	});

	it("keeps the selection and shows the reason when a change fails", async () => {
		const handlers = renderWorkspace();
		handlers.onBatch.mockRejectedValue(new Error("node not found"));
		await check("Select Page a");
		fireEvent.click(await button("Unstar"));
		expect(await screen.findByText("node not found")).toBeTruthy();
		expect(screen.getByText("1 selected")).toBeTruthy();
	});
});

describe("Restoring deleted items", () => {
	it("uses the returned node for a single restore without fetching the tree again", async () => {
		const getLibraryTree = vi.fn(async () => ({
			library: testLibrary,
			nodes: structuredClone(nodes),
		}));
		const app = await renderApp({
			path: "/libraries?folderId=dev&nodeId=gone&deleted=true",
			client: {
				getLibraryTree,
				restoreNode: async (id) =>
					bookmarkNode({ id, parentId: "dev", title: "Restored wiki" }),
			},
		});
		const restore = await button("Restore");
		getLibraryTree.mockClear();
		fireEvent.click(restore);
		const list = await screen.findByRole("list", { name: "Folder contents" });
		expect(
			await within(list).findByRole("button", { name: /^Restored wiki/ }),
		).toBeTruthy();
		expect(getLibraryTree).not.toHaveBeenCalled();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("asks whether its contents come back too", async () => {
		const handlers = renderWorkspace({
			selectedNodeId: "attic",
			showDeleted: true,
		});
		expect(await screen.findByText(/with 1 item inside/)).toBeTruthy();
		fireEvent.click(await button("Restore folder only"));
		expect(handlers.onRestoreNode).toHaveBeenLastCalledWith("attic", false);
		fireEvent.click(await button("Restore folder & contents"));
		expect(handlers.onRestoreNode).toHaveBeenLastCalledWith("attic", true);
	});

	it("sends the choice and re-reads the tree", async () => {
		let current = nodes;
		const getLibraryTree = vi.fn(async () => ({
			library: testLibrary,
			nodes: structuredClone(current),
		}));
		const restoreNode = vi.fn<AppCoreApi["restoreNode"]>(async () => {
			current = nodes.map((node) =>
				node.id.startsWith("attic") ? { ...node, isDeleted: false } : node,
			);
			return current.find((node) => node.id === "attic") ?? nodes[0];
		});
		const app = await renderApp({
			path: "/libraries?folderId=dev&nodeId=attic&deleted=true",
			client: { getLibraryTree, restoreNode },
		});
		fireEvent.click(await button("Restore folder & contents"));
		await vi.waitFor(() =>
			expect(restoreNode).toHaveBeenCalledWith("attic", { recursive: true }),
		);
		const list = await screen.findByRole("list", { name: "Folder contents" });
		await vi.waitFor(() =>
			expect(
				within(list).getByRole("button", { name: /^Attic/ }).textContent,
			).toContain("1 inside"),
		);
		expect(app.solidDiagnostics()).toEqual([]);
	});
});

describe("Batch changes on the route", () => {
	it("sends one request, reports it, refreshes, and clears the selection", async () => {
		let current = nodes;
		const batchNodes = vi.fn(
			async ({ libraryId, nodeIds, action }: AppCoreBatchNodesInput) => {
				current = nodes.map((node) =>
					nodeIds.includes(node.id) ? { ...node, parentId: "read" } : node,
				);
				return {
					libraryId,
					action: action.type,
					affectedCount: nodeIds.length,
					nodes: current.filter((node) => nodeIds.includes(node.id)),
				};
			},
		);
		const app = await renderApp({
			path: "/libraries?folderId=dev",
			client: {
				getLibraryTree: async () => ({
					library: testLibrary,
					nodes: structuredClone(current),
				}),
				batchNodes,
			},
		});
		await check("Select Page a");
		await check("Select Page c", true);
		fireEvent.click(await button("Move"));
		fireEvent.change(await screen.findByLabelText("Folder"), {
			target: { value: "read" },
		});
		fireEvent.click(await button("Move here"));
		await vi.waitFor(() =>
			expect(batchNodes).toHaveBeenCalledWith({
				libraryId: "library",
				nodeIds: ["a", "b", "c"],
				action: { type: "move", parentId: "read" },
			}),
		);
		await vi.waitFor(() => expect(screen.queryByText("Page a")).toBeNull());
		expect(screen.queryByRole("toolbar")).toBeNull();
		expect(toastMock.success.mock.calls[0]?.[0]).toBe(
			"Moved 3 items to Reading.",
		);
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("offers Undo after deleting items without contents", async () => {
		const batchNodes = vi.fn(
			async ({ libraryId, nodeIds, action }: AppCoreBatchNodesInput) => ({
				libraryId,
				action: action.type,
				affectedCount: nodeIds.length,
				nodes: [],
			}),
		);
		await renderApp({
			path: "/libraries?folderId=dev&nodeId=a",
			client: {
				getLibraryTree: async () => ({ library: testLibrary, nodes }),
				batchNodes,
			},
		});
		await check("Select Page a");
		fireEvent.click(await button("Delete"));
		fireEvent.click(await button("Delete 1 item"));
		await vi.waitFor(() => expect(toastMock.success).toHaveBeenCalled());
		toastMock.success.mock.calls[0]?.[1]?.action.onClick();
		await vi.waitFor(() =>
			expect(batchNodes).toHaveBeenLastCalledWith({
				libraryId: "library",
				nodeIds: ["a"],
				action: { type: "restore", recursive: false },
			}),
		);
		await vi.waitFor(() =>
			expect(screen.queryByRole("region", { name: "Details" })).toBeNull(),
		);
	});
});
