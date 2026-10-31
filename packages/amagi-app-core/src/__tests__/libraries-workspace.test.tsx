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
import type { AppCoreApi } from "../api-client";
import {
	LibrariesWorkspace,
	type LibrariesWorkspaceProps,
} from "../routes/_app/libraries/-libraries-workspace";
import { BookmarkTree } from "../routes/_app/libraries/-tree-model";
import { renderApp, testLibrary } from "../testing/app.fixture";
import { bookmarkNode, libraryNodes } from "../testing/bookmark.fixture";

const noMeta = {
	description: null,
	tags: [],
	starred: false,
	readingState: null,
};

afterEach(() => {
	cleanup();
});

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
		onEnrichNode: vi.fn<LibrariesWorkspaceProps["onEnrichNode"]>(),
		onBatch: vi.fn(async () => {}),
	};
	render(() => (
		<LibrariesWorkspace
			busy={false}
			folderId="dev"
			inVault={false}
			enrichingNodeId={null}
			selectedNodeId={null}
			showDeleted={false}
			starredOnly={false}
			tree={new BookmarkTree(libraryNodes)}
			{...handlers}
			{...overrides}
		/>
	));
	return handlers;
}

describe("LibrariesWorkspace", () => {
	it("opens folders and hides deleted items until asked", async () => {
		const handlers = renderWorkspace();
		const list = await screen.findByRole("list", { name: "Folder contents" });
		expect(within(list).queryByText("Old wiki")).toBeNull();
		fireEvent.click(within(list).getByText("Rust"));
		expect(handlers.onOpenFolder).toHaveBeenCalledWith("rust");
		fireEvent.click(screen.getByRole("checkbox", { name: "1 deleted" }));
		expect(handlers.onShowDeletedChange).toHaveBeenCalledWith(true);
	});

	it("marks a web bookmark with its host's initial and requests no image", async () => {
		renderWorkspace({ folderId: "rust" });
		const row = await screen.findByRole("button", { name: /The Rust Book/ });
		expect(row.querySelector(".icon-tile")?.textContent).toBe("D");
		expect(document.querySelector("img")).toBeNull();
	});

	it("adds a bookmark without inventing a sort key", async () => {
		const handlers = renderWorkspace();
		fireEvent.click(await screen.findByRole("button", { name: "Add" }));
		fireEvent.input(await screen.findByLabelText("Address"), {
			target: { value: "lwn.net" },
		});
		fireEvent.click(
			await screen.findByRole("button", { name: "Add bookmark" }),
		);
		await vi.waitFor(() =>
			expect(handlers.onCreateNode).toHaveBeenCalledWith({
				parentId: "dev",
				nodeType: "bookmark",
				title: "lwn.net",
				url: "https://lwn.net",
			}),
		);
	});

	it("rejects an address that is not a URL", async () => {
		const handlers = renderWorkspace();
		fireEvent.click(await screen.findByRole("button", { name: "Add" }));
		fireEvent.input(await screen.findByLabelText("Address"), {
			target: { value: "two words" },
		});
		fireEvent.click(
			await screen.findByRole("button", { name: "Add bookmark" }),
		);
		expect(await screen.findByText(/Enter a web address/)).toBeTruthy();
		expect(handlers.onCreateNode).not.toHaveBeenCalled();
	});

	it("deletes a folder only after confirming its contents", async () => {
		const handlers = renderWorkspace({ selectedNodeId: "dev" });
		fireEvent.click(
			await screen.findByRole("button", { name: "Delete folder" }),
		);
		expect(handlers.onDeleteNode).not.toHaveBeenCalled();
		const dialog = await screen.findByRole("dialog");
		expect(dialog.textContent).toContain("2 items");
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Delete folder" }),
		);
		expect(handlers.onDeleteNode).toHaveBeenCalledWith("dev", true);
	});

	it("keeps the library root read only", async () => {
		renderWorkspace({ folderId: "root", selectedNodeId: "root" });
		expect(
			(await screen.findByLabelText<HTMLInputElement>("Title")).disabled,
		).toBe(true);
		expect(screen.queryByLabelText("Folder")).toBeNull();
		expect(screen.queryByRole("button", { name: /^Delete/ })).toBeNull();
	});

	it("offers restore instead of edits for a deleted item", async () => {
		const handlers = renderWorkspace({
			selectedNodeId: "gone",
			showDeleted: true,
		});
		fireEvent.click(await screen.findByRole("button", { name: "Restore" }));
		expect(handlers.onRestoreNode).toHaveBeenCalledWith("gone", false);
		expect(screen.queryByRole("button", { name: /^Delete/ })).toBeNull();
	});

	it("saves a rename and a move as separate inputs", async () => {
		const handlers = renderWorkspace({ selectedNodeId: "rust" });
		fireEvent.input(await screen.findByLabelText("Title"), {
			target: { value: "Rust lang" },
		});
		fireEvent.change(screen.getByLabelText("Folder"), {
			target: { value: "read" },
		});
		fireEvent.click(
			await screen.findByRole("button", { name: "Save changes" }),
		);
		expect(handlers.onSaveNode).toHaveBeenCalledWith("rust", {
			update: { title: "Rust lang" },
			move: { parentId: "read" },
			meta: null,
		});
	});

	it("edits stars, tags, notes, and reading state in one save", async () => {
		const handlers = renderWorkspace({
			folderId: "rust",
			selectedNodeId: "book",
			tree: new BookmarkTree(
				libraryNodes.map((node) =>
					node.id === "book"
						? { ...node, meta: { ...noMeta, tags: ["rust", "old"] } }
						: node,
				),
			),
		});
		const tags = await screen.findByLabelText<HTMLInputElement>("Tags");
		expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
		fireEvent.input(tags, { target: { value: "Systems, RUST," } });
		await screen.findByText("systems");
		expect(tags.value).toBe("");
		fireEvent.input(tags, { target: { value: "  Book " } });
		fireEvent.keyDown(tags, { key: "Enter" });
		await screen.findByText("book");
		fireEvent.click(screen.getByRole("button", { name: "Remove tag old" }));
		fireEvent.click(screen.getByRole("button", { name: "Starred" }));
		fireEvent.input(screen.getByLabelText("Notes"), {
			target: { value: " Read the traits chapter " },
		});
		fireEvent.change(screen.getByLabelText("Reading state"), {
			target: { value: "reading" },
		});
		fireEvent.click(
			await screen.findByRole("button", { name: "Save changes" }),
		);
		expect(handlers.onSaveNode).toHaveBeenCalledWith("book", {
			update: null,
			move: null,
			meta: {
				description: "Read the traits chapter",
				tags: ["rust", "systems", "book"],
				starred: true,
				readingState: "reading",
			},
		});
	});

	it("clears notes and reading state with empty strings", async () => {
		const handlers = renderWorkspace({
			folderId: "rust",
			selectedNodeId: "book",
			tree: new BookmarkTree(
				libraryNodes.map((node) =>
					node.id === "book"
						? {
								...node,
								meta: { ...noMeta, description: "Old", readingState: "unread" },
							}
						: node,
				),
			),
		});
		fireEvent.input(await screen.findByLabelText("Notes"), {
			target: { value: "  " },
		});
		fireEvent.change(screen.getByLabelText("Reading state"), {
			target: { value: "" },
		});
		fireEvent.click(
			await screen.findByRole("button", { name: "Save changes" }),
		);
		expect(handlers.onSaveNode).toHaveBeenCalledWith("book", {
			update: null,
			move: null,
			meta: { description: "", readingState: "" },
		});
	});

	it("keeps a tag that was typed but not entered", async () => {
		renderWorkspace({ folderId: "rust", selectedNodeId: "book" });
		const tags = await screen.findByLabelText("Tags");
		fireEvent.input(tags, { target: { value: "later" } });
		fireEvent.blur(tags);
		expect(
			await screen.findByRole("button", { name: "Remove tag later" }),
		).toBeTruthy();
		expect(screen.getByRole("button", { name: "Save changes" })).toBeTruthy();
		// Delete shrinks to its icon beside them, but keeps its name.
		expect(
			screen.getByRole("button", { name: "Delete bookmark" }),
		).toBeTruthy();
	});

	it("gives folders no reading state, and the root no metadata", async () => {
		renderWorkspace({ selectedNodeId: "rust" });
		expect(await screen.findByLabelText("Tags")).toBeTruthy();
		expect(screen.queryByLabelText("Reading state")).toBeNull();
		cleanup();
		renderWorkspace({ folderId: "root", selectedNodeId: "root" });
		await screen.findByLabelText("Title");
		expect(screen.queryByLabelText("Tags")).toBeNull();
		expect(screen.queryByRole("button", { name: "Starred" })).toBeNull();
	});

	it("keeps unsaved fields when only part of a save reached the server", async () => {
		const [tree, setTree] = createSignal(new BookmarkTree(libraryNodes));
		render(() => (
			<LibrariesWorkspace
				busy={false}
				folderId="rust"
				inVault={false}
				enrichingNodeId={null}
				onEnrichNode={vi.fn()}
				onBatch={async () => {}}
				onCreateNode={async () => true}
				onDeleteNode={vi.fn()}
				onMoveNode={vi.fn()}
				onOpenFolder={vi.fn()}
				onRestoreNode={vi.fn()}
				onSaveNode={vi.fn()}
				onSelectNode={vi.fn()}
				onShowDeletedChange={vi.fn()}
				onStarredOnlyChange={vi.fn()}
				selectedNodeId="book"
				showDeleted={false}
				starredOnly={false}
				tree={tree()}
			/>
		));
		fireEvent.input(await screen.findByLabelText("Title"), {
			target: { value: "The Book" },
		});
		fireEvent.input(screen.getByLabelText("Notes"), {
			target: { value: "Keep me" },
		});
		setTree(
			new BookmarkTree(
				libraryNodes.map((node) =>
					node.id === "book" ? { ...node, title: "The Book!" } : node,
				),
			),
		);
		await vi.waitFor(() =>
			expect(screen.getByLabelText<HTMLInputElement>("Title").value).toBe(
				"The Book!",
			),
		);
		expect(screen.getByLabelText<HTMLInputElement>("Notes").value).toBe(
			"Keep me",
		);
	});

	it("marks starred items, names a few tags, and can list only starred ones", async () => {
		const tree = new BookmarkTree([
			...libraryNodes,
			bookmarkNode({
				id: "tagged",
				parentId: "dev",
				title: "Tagged page",
				meta: { ...noMeta, starred: true, tags: ["a", "b", "c", "d"] },
			}),
		]);
		const handlers = renderWorkspace({ tree });
		const row = await screen.findByRole("button", { name: /Tagged page/ });
		expect(row.textContent).toContain("Starred");
		expect(row.textContent).toContain("a, b, c +1");
		fireEvent.click(screen.getByRole("button", { name: "Starred only" }));
		expect(handlers.onStarredOnlyChange).toHaveBeenCalledWith(true);
		cleanup();

		renderWorkspace({ starredOnly: true, tree });
		const list = await screen.findByRole("list", { name: "Folder contents" });
		expect(within(list).getByText("Tagged page")).toBeTruthy();
		expect(within(list).queryByText("Rust")).toBeNull();
		cleanup();

		renderWorkspace({ starredOnly: true });
		expect(await screen.findByText("Nothing starred here")).toBeTruthy();
	});
});

describe("Libraries route", () => {
	it("sends only the metadata request when only metadata changed", async () => {
		const nodes = libraryNodes.map((node) => ({ ...node }));
		const updateNode = vi.fn();
		const moveNode = vi.fn();
		const updateNodeMeta = vi.fn<AppCoreApi["updateNodeMeta"]>(
			async ({ nodeId, input }) => {
				const node = nodes.find((entry) => entry.id === nodeId);
				if (!node) {
					throw new Error("missing");
				}
				node.meta = {
					...noMeta,
					...node.meta,
					starred: input.starred ?? false,
				};
				return node;
			},
		);
		const app = await renderApp({
			path: "/libraries?folderId=rust&nodeId=book",
			client: {
				getLibraryTree: async () => ({
					library: testLibrary,
					nodes: structuredClone(nodes),
				}),
				updateNode,
				moveNode,
				updateNodeMeta,
			},
		});
		const star = await screen.findByRole("button", { name: "Starred" });
		fireEvent.click(star);
		fireEvent.click(
			await screen.findByRole("button", { name: "Save changes" }),
		);
		await vi.waitFor(() =>
			expect(updateNodeMeta).toHaveBeenCalledWith({
				nodeId: "book",
				input: { starred: true },
			}),
		);
		const row = screen.getByRole("button", { name: /The Rust Book/ });
		await vi.waitFor(() => expect(row.textContent).toContain("Starred"));
		expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
		expect(updateNode).not.toHaveBeenCalled();
		expect(moveNode).not.toHaveBeenCalled();
		expect(app.solidDiagnostics()).toEqual([]);
	});
});
