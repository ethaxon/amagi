// @vitest-environment happy-dom

import { fireEvent, screen, waitFor, within } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
	AppCoreApi,
	AppCoreLibraryDuplicatesView,
	AppCoreLibraryView,
} from "../api-client";
import { renderApp, testLibrary } from "../testing/app.fixture";
import { bookmarkNode, libraryNodes } from "../testing/bookmark.fixture";

const { toastMock } = vi.hoisted(() => ({
	toastMock: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("solid-sonner", () => ({
	toast: toastMock,
	Toaster: () => null,
}));

const second: AppCoreLibraryView = {
	...testLibrary,
	id: "library-2",
	name: "Work",
};

const button = (name: string) =>
	screen.findByRole<HTMLButtonElement>("button", { name });

afterEach(() => {
	vi.clearAllMocks();
});

describe("Library settings", () => {
	it("renames the active library", async () => {
		let name = testLibrary.name;
		const updateLibrary = vi.fn<AppCoreApi["updateLibrary"]>(
			async (_, input) => {
				name = input.name;
				return { ...testLibrary, name };
			},
		);
		const app = await renderApp({
			path: "/libraries",
			client: {
				listLibraries: async () => [{ ...testLibrary, name }],
				updateLibrary,
			},
		});
		fireEvent.click(await button("Library settings"));
		const field =
			await screen.findByLabelText<HTMLInputElement>("Library name");
		expect(field.value).toBe("Daily library");
		expect((await button("Rename")).disabled).toBe(true);
		fireEvent.input(field, { target: { value: "  Work Reading " } });
		await waitFor(async () =>
			expect((await button("Rename")).disabled).toBe(false),
		);
		fireEvent.click(await button("Rename"));
		expect(
			await screen.findByRole("option", { name: "Work Reading" }),
		).toBeTruthy();
		expect(updateLibrary).toHaveBeenCalledWith("library", {
			name: "Work Reading",
		});
		await waitFor(() =>
			expect(screen.queryByLabelText("Library name")).toBeNull(),
		);
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("keeps the dialog and the text when a rename fails", async () => {
		await renderApp({
			path: "/libraries",
			client: {
				updateLibrary: async () => {
					throw new Error("server is down");
				},
			},
		});
		fireEvent.click(await button("Library settings"));
		const field =
			await screen.findByLabelText<HTMLInputElement>("Library name");
		fireEvent.input(field, { target: { value: "Other" } });
		await waitFor(async () =>
			expect((await button("Rename")).disabled).toBe(false),
		);
		fireEvent.click(await button("Rename"));
		expect(await screen.findByText("server is down")).toBeTruthy();
		expect(field.value).toBe("Other");
	});

	it("does not offer to delete the only library", async () => {
		await renderApp({ path: "/libraries" });
		fireEvent.click(await button("Library settings"));
		expect((await button("Delete library")).disabled).toBe(true);
		expect(screen.getByText(/This is your only library/)).toBeTruthy();
	});

	it("deletes after confirming and shows the next library", async () => {
		const deleteLibrary = vi.fn(async (id: string) => ({ deleted: true, id }));
		const getLibraryTree = vi.fn(async (id: string) => ({
			library: id === second.id ? second : testLibrary,
			nodes: libraryNodes.map((node) => ({ ...node, libraryId: id })),
		}));
		const app = await renderApp({
			path: "/libraries?libraryId=library&folderId=dev",
			client: {
				listLibraries: async () => [testLibrary, second],
				deleteLibrary,
				getLibraryTree,
			},
		});
		fireEvent.click(await button("Library settings"));
		fireEvent.click(await button("Delete library"));
		expect(await screen.findByText(/removed for good/)).toBeTruthy();
		expect(deleteLibrary).not.toHaveBeenCalled();
		fireEvent.click(await button("Delete library"));
		// happy-dom keeps removed options, so the switcher's value tells.
		await waitFor(() =>
			expect(screen.getByLabelText<HTMLSelectElement>("Library").value).toBe(
				"library-2",
			),
		);
		expect(deleteLibrary).toHaveBeenCalledWith("library");
		await waitFor(() =>
			expect(getLibraryTree).toHaveBeenLastCalledWith("library-2"),
		);
		expect(app.history.location.search).toBe("");
		await waitFor(() =>
			expect(screen.queryByText(/removed for good/)).toBeNull(),
		);
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("explains last_normal_library where it happened", async () => {
		await renderApp({
			path: "/libraries",
			client: {
				listLibraries: async () => [testLibrary, second],
				deleteLibrary: async () => {
					throw Object.assign(new Error("conflict"), {
						code: "last_normal_library",
					});
				},
			},
		});
		fireEvent.click(await button("Library settings"));
		fireEvent.click(await button("Delete library"));
		await screen.findByText(/removed for good/);
		fireEvent.click(await button("Delete library"));
		expect(await screen.findByText(/This is your only library/)).toBeTruthy();
		expect(screen.getByRole("option", { name: "Daily library" })).toBeTruthy();
	});
});

const copy = (id: string, overrides = {}) =>
	bookmarkNode({
		id,
		title: `Copy ${id}`,
		url: "https://example.com/article",
		urlNormalized: "https://example.com/article",
		...overrides,
	});

const duplicates: AppCoreLibraryDuplicatesView = {
	libraryId: "library",
	totalGroups: 2,
	totalDuplicateNodes: 5,
	groups: [
		{
			normalizedUrl: "https://example.com/article",
			suggestedKeepNodeId: "two",
			items: [
				{ node: copy("one"), path: ["Dev", "Rust"] },
				{
					node: copy("two", {
						meta: {
							description: null,
							tags: ["reading"],
							starred: true,
							readingState: null,
						},
					}),
					path: ["Reading"],
				},
				{ node: copy("three"), path: [] },
			],
		},
		{
			normalizedUrl: "https://other.example/",
			suggestedKeepNodeId: "four",
			items: [
				{ node: copy("four"), path: ["Dev"] },
				{ node: copy("five"), path: ["Dev"] },
			],
		},
	],
};

describe("Duplicates", () => {
	it("lists groups with their places and merges one, keeping the chosen copy", async () => {
		let current = duplicates;
		const listLibraryDuplicates = vi.fn(async () => current);
		const getLibraryTree = vi.fn(async () => ({
			library: testLibrary,
			nodes: libraryNodes,
		}));
		const mergeLibraryDuplicates = vi.fn<AppCoreApi["mergeLibraryDuplicates"]>(
			async (_, input) => {
				current = {
					...duplicates,
					totalGroups: 1,
					totalDuplicateNodes: 2,
					groups: duplicates.groups.slice(1),
				};
				return {
					keepNode: copy(input.keepNodeId),
					removedNodeIds: input.removeNodeIds,
				};
			},
		);
		const app = await renderApp({
			path: "/libraries",
			client: { listLibraryDuplicates, getLibraryTree, mergeLibraryDuplicates },
		});
		await screen.findByRole("list", { name: "Folder contents" });
		expect(listLibraryDuplicates).not.toHaveBeenCalled();
		fireEvent.click(await button("Duplicates"));
		expect(await screen.findByText(/2 addresses are saved/)).toBeTruthy();
		const group = within(
			screen.getByRole("group", { name: /example\.com\/article/ }),
		);
		expect(group.getByText(/Dev \/ Rust/)).toBeTruthy();
		expect(group.getByText(/Top level/)).toBeTruthy();
		expect(group.getByText("reading")).toBeTruthy();
		const radios = group.getAllByRole<HTMLInputElement>("radio");
		expect(radios.map((radio) => radio.checked)).toEqual([false, true, false]);
		expect(
			group.getByRole<HTMLInputElement>("checkbox", {
				name: "Merge tags & notes",
			}).checked,
		).toBe(true);
		const reads = getLibraryTree.mock.calls.length;
		fireEvent.click(radios[0]);
		await waitFor(() => expect(radios[0].checked).toBe(true));
		fireEvent.click(group.getByRole("button", { name: /^Merge group/ }));
		expect(await screen.findByText(/One address is saved/)).toBeTruthy();
		expect(mergeLibraryDuplicates).toHaveBeenCalledWith("library", {
			keepNodeId: "one",
			removeNodeIds: ["two", "three"],
			mergeMeta: true,
		});
		expect(screen.queryByText("https://example.com/article")).toBeNull();
		expect(getLibraryTree.mock.calls.length).toBeGreaterThan(reads);
		expect(toastMock.success).toHaveBeenCalled();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("leaves metadata alone when asked to, and keeps a failure in its group", async () => {
		const mergeLibraryDuplicates = vi.fn(async () => {
			throw new Error("node not found");
		});
		await renderApp({
			path: "/libraries",
			client: {
				listLibraryDuplicates: async () => duplicates,
				mergeLibraryDuplicates,
			},
		});
		fireEvent.click(await button("Duplicates"));
		const group = within(
			await screen.findByRole("group", { name: /other\.example/ }),
		);
		fireEvent.click(group.getByRole("checkbox"));
		await waitFor(() =>
			expect(group.getByRole<HTMLInputElement>("checkbox").checked).toBe(false),
		);
		fireEvent.click(group.getByRole("button", { name: /^Merge group/ }));
		expect(await group.findByText("node not found")).toBeTruthy();
		expect(mergeLibraryDuplicates).toHaveBeenCalledWith("library", {
			keepNodeId: "four",
			removeNodeIds: ["five"],
			mergeMeta: false,
		});
	});

	it("says when there are none, and retries a failed read", async () => {
		const listLibraryDuplicates = vi
			.fn<AppCoreApi["listLibraryDuplicates"]>()
			.mockRejectedValueOnce(new Error("server is down"))
			.mockResolvedValue({
				libraryId: "library",
				totalGroups: 0,
				totalDuplicateNodes: 0,
				groups: [],
			});
		const app = await renderApp({
			path: "/libraries",
			client: { listLibraryDuplicates },
		});
		fireEvent.click(await button("Duplicates"));
		expect(await screen.findByText("server is down")).toBeTruthy();
		fireEvent.click(await button("Retry"));
		expect(await screen.findByText(/saved only once/)).toBeTruthy();
		expect(app.solidDiagnostics()).toEqual([]);
	});
});
