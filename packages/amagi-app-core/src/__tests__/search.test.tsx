// @vitest-environment happy-dom

import { fireEvent, screen, waitFor } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import type {
	AppCoreSearchBookmarksOptions,
	AppCoreSearchBookmarksResponse,
	AppCoreSearchResultItemView,
} from "../api-client";
import { renderApp, testLibrary } from "../testing/app.fixture";
import { bookmarkNode } from "../testing/bookmark.fixture";

type Search = (
	options?: AppCoreSearchBookmarksOptions,
) => Promise<AppCoreSearchBookmarksResponse>;

function result(id: string, title = id): AppCoreSearchResultItemView {
	return {
		node: bookmarkNode({
			id,
			parentId: "dev",
			title,
			url: `https://${id}.example/`,
			meta: {
				description: "Systems programming language",
				tags: ["rust", "systems", "docs", "book"],
				starred: true,
				readingState: null,
			},
		}),
		libraryKind: "normal" as const,
		libraryName: "Daily library",
		path: ["Daily library", "Development"],
	};
}

const found: AppCoreSearchBookmarksResponse = {
	items: [result("rust", "Rust")],
	totalCount: 1,
	nextCursor: null,
};

const box = () =>
	screen.findByRole<HTMLInputElement>("searchbox", {
		name: "Search bookmarks and folders",
	});

describe("Search route", () => {
	it("asks the server nothing until there is something to look for", async () => {
		const searchBookmarks = vi.fn<Search>(async () => found);
		const app = await renderApp({
			path: "/search?libraryId=library",
			client: { searchBookmarks },
		});
		expect(await screen.findByText("Find a bookmark")).toBeTruthy();
		expect(searchBookmarks).not.toHaveBeenCalled();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("searches once typing pauses and shows what the server found", async () => {
		const searchBookmarks = vi.fn<Search>(async () => found);
		const app = await renderApp({
			path: "/search",
			client: { searchBookmarks },
		});
		const input = await box();
		for (const value of ["r", "ru", "rust "]) {
			fireEvent.input(input, { target: { value } });
		}
		const link = await screen.findByRole("link", { name: /Rust/ });
		expect(searchBookmarks.mock.calls).toEqual([[{ q: "rust", limit: 50 }]]);
		expect(input.value).toBe("rust ");
		expect(screen.getByText("1 match")).toBeTruthy();
		expect(link.textContent).toContain("Starred");
		expect(link.textContent).toContain("rust, systems, docs +1");
		expect(link.textContent).toContain("Systems programming language");
		expect(link.textContent).toContain("https://rust.example/");
		expect(link.textContent).toContain("Daily library / Development");
		expect(link.getAttribute("href")).toBe(
			"/libraries/library/dev?nodeId=rust",
		);
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("keeps what is typed while earlier results are on the way", async () => {
		let answer: (response: AppCoreSearchBookmarksResponse) => void = () => {};
		const searchBookmarks = vi.fn<Search>(
			() =>
				new Promise((resolve) => {
					answer = resolve;
				}),
		);
		const app = await renderApp({
			path: "/search?q=rust",
			client: { searchBookmarks },
		});
		const input = await box();
		expect(input.value).toBe("rust");
		expect(await screen.findByText("Searching…")).toBeTruthy();
		answer(found);
		expect(await screen.findByText("1 match")).toBeTruthy();

		fireEvent.input(input, { target: { value: "lua" } });
		await waitFor(() =>
			expect(searchBookmarks).toHaveBeenLastCalledWith({
				q: "lua",
				limit: 50,
			}),
		);
		fireEvent.input(input, { target: { value: "lua jit" } });
		answer({ ...found, items: [result("lua", "Lua")] });
		expect(await screen.findByText("Lua")).toBeTruthy();
		expect(input.value).toBe("lua jit");
		await waitFor(() =>
			expect(searchBookmarks).toHaveBeenLastCalledWith({
				q: "lua jit",
				limit: 50,
			}),
		);
		answer({ items: [], totalCount: 0, nextCursor: null });
		expect(await screen.findByText("No matches")).toBeTruthy();
		expect(input.value).toBe("lua jit");
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("takes the query of a link over what was typed", async () => {
		const app = await renderApp({
			path: "/search?q=2026",
			client: { searchBookmarks: async () => found },
		});
		const input = await box();
		await waitFor(() => expect(input.value).toBe("2026"));
		app.history.push("/search");
		await waitFor(() => expect(input.value).toBe(""));
		expect(await screen.findByText("Find a bookmark")).toBeTruthy();
	});

	it("filters by tags, stars, and library through the URL", async () => {
		const searchBookmarks = vi.fn<Search>(async () => found);
		const app = await renderApp({
			path: "/search",
			client: {
				searchBookmarks,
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
		const tags = await screen.findByLabelText<HTMLInputElement>("Tags");
		fireEvent.input(tags, { target: { value: "Rust, RUST,docs" } });
		fireEvent.keyDown(tags, { key: "Enter" });
		await waitFor(() =>
			expect(searchBookmarks).toHaveBeenLastCalledWith({
				tags: ["rust", "docs"],
				limit: 50,
			}),
		);
		const starred = screen.getByRole("button", { name: "Starred" });
		expect(starred.getAttribute("aria-pressed")).toBe("false");
		fireEvent.click(starred);
		await waitFor(() =>
			expect(searchBookmarks).toHaveBeenLastCalledWith({
				tags: ["rust", "docs"],
				starred: true,
				limit: 50,
			}),
		);
		expect(starred.getAttribute("aria-pressed")).toBe("true");
		expect(screen.queryByRole("option", { name: "Secrets" })).toBeNull();
		fireEvent.change(screen.getByLabelText("Library"), {
			target: { value: "second" },
		});
		fireEvent.click(
			await screen.findByRole("button", { name: "Remove tag rust" }),
		);
		await waitFor(() =>
			expect(searchBookmarks).toHaveBeenLastCalledWith({
				libraryId: "second",
				tags: ["docs"],
				starred: true,
				limit: 50,
			}),
		);
		expect(app.history.location.search).toContain("starred=true");
		expect(app.history.location.search).toContain("tags=docs");
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("reads every filter from the URL and answers controls before results", async () => {
		const searchBookmarks = vi
			.fn<Search>()
			.mockResolvedValueOnce(found)
			.mockReturnValue(new Promise(() => {}));
		await renderApp({
			path: "/search?tags=Rust,docs&starred=true",
			client: { searchBookmarks },
		});
		expect(await screen.findByText("1 match")).toBeTruthy();
		expect(searchBookmarks).toHaveBeenCalledWith({
			tags: ["rust", "docs"],
			starred: true,
			limit: 50,
		});
		const starred = screen.getByRole("button", { name: "Starred" });
		fireEvent.click(starred);
		await waitFor(() =>
			expect(starred.getAttribute("aria-pressed")).toBe("false"),
		);
	});

	it("appends the next page, and keeps the first when that fails", async () => {
		const searchBookmarks = vi.fn<Search>(async (options) => {
			if (!options?.cursor) {
				return {
					items: [result("one"), result("two")],
					totalCount: 3,
					nextCursor: "2",
				};
			}
			if (searchBookmarks.mock.calls.length === 2) {
				throw new Error("page is gone");
			}
			return {
				items: [result("two"), result("three")],
				totalCount: 3,
				nextCursor: null,
			};
		});
		const app = await renderApp({
			path: "/search?q=e",
			client: { searchBookmarks },
		});
		expect(await screen.findByText("3 matches, first 2 shown")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Load more" }));
		expect(await screen.findByText("page is gone")).toBeTruthy();
		expect(screen.getByText("one")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Retry" }));
		expect(await screen.findByText("three")).toBeTruthy();
		expect(searchBookmarks).toHaveBeenLastCalledWith({
			q: "e",
			limit: 50,
			cursor: "2",
		});
		expect(screen.getByText("3 matches")).toBeTruthy();
		expect(screen.getAllByText("two")).toHaveLength(1);
		expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("shows a failure in place and retries it", async () => {
		const searchBookmarks = vi
			.fn<Search>()
			.mockRejectedValueOnce(new Error("server is down"))
			.mockResolvedValue(found);
		const app = await renderApp({
			path: "/search?q=rust",
			client: { searchBookmarks },
		});
		expect(await screen.findByText("server is down")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Retry" }));
		expect(await screen.findByText("1 match")).toBeTruthy();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("leaves vaults out until asked, and marks what is found in one", async () => {
		const searchBookmarks = vi.fn<Search>(async (options) =>
			options?.includeVault
				? {
						items: [
							...found.items,
							{
								...result("secret", "Secret"),
								node: {
									...result("secret", "Secret").node,
									libraryId: "vault",
								},
								libraryKind: "vault" as const,
								libraryName: "Private",
							},
						],
						totalCount: 2,
						nextCursor: null,
					}
				: found,
		);
		const app = await renderApp({
			path: "/search?q=rust",
			client: {
				searchBookmarks,
				listVaultLibraries: async () => [
					{
						...testLibrary,
						kind: "vault",
						id: "vault",
						unlocked: true,
						unlockSessionId: "session",
						expiresAt: "2999-01-01T00:00:00Z",
						authMethod: "webauthn",
					},
				],
			},
		});
		expect(await screen.findByText("1 match")).toBeTruthy();
		const toggle = screen.getByRole<HTMLInputElement>("checkbox", {
			name: "Include unlocked vault",
		});
		expect(toggle.checked).toBe(false);
		fireEvent.click(toggle);
		expect(await screen.findByText("2 matches")).toBeTruthy();
		expect(searchBookmarks).toHaveBeenLastCalledWith({
			q: "rust",
			includeVault: true,
			limit: 50,
		});
		expect(app.history.location.search).toContain("includeVault=true");
		const secret = screen.getByRole("link", { name: /Secret/ });
		expect(secret.textContent).toContain("In a vault");
		expect(secret.getAttribute("href")).toBe(
			"/vault/libraries/vault/dev?nodeId=secret",
		);
		const normal = screen.getByRole("link", { name: /Rust/ });
		expect(normal.textContent).not.toContain("In a vault");
		expect(normal.getAttribute("href")).toContain("/libraries/");

		app.history.push("/libraries");
		await waitFor(() =>
			expect(
				JSON.stringify(
					app.queryClient
						.getQueryCache()
						.findAll()
						.map((query) => query.state.data ?? null),
				),
			).not.toContain("Secret"),
		);
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("points to the vault when it is locked, or searches without it", async () => {
		const searchBookmarks = vi.fn<Search>(async (options) => {
			if (options?.includeVault) {
				throw Object.assign(new Error("vault is locked"), {
					code: "vault_unlock_required",
				});
			}
			return found;
		});
		const app = await renderApp({
			path: "/search?q=rust&includeVault=true",
			client: { searchBookmarks },
		});
		expect(await screen.findByText("Your vault is locked")).toBeTruthy();
		expect(
			screen
				.getByRole("link", { name: "Unlock it in Vault" })
				.getAttribute("href"),
		).toBe("/vault");
		expect(searchBookmarks).toHaveBeenCalledTimes(1);
		expect(screen.queryByRole("alert")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Search without it" }));
		expect(await screen.findByText("1 match")).toBeTruthy();
		expect(app.history.location.search).toBe("?q=rust");
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("drops earlier pages when a vault locks between them", async () => {
		await renderApp({
			path: "/search?q=e&includeVault=true",
			client: {
				searchBookmarks: async (options) => {
					if (options?.cursor) {
						throw Object.assign(new Error("vault is locked"), {
							code: "vault_unlock_required",
						});
					}
					return { items: [result("one")], totalCount: 2, nextCursor: "1" };
				},
			},
		});
		fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
		expect(await screen.findByText("Your vault is locked")).toBeTruthy();
		expect(screen.queryByText("one")).toBeNull();
	});
});
