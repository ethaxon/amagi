// @vitest-environment happy-dom

import { cleanup, fireEvent, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppCoreApi, NormalLibrary } from "../api-client";
import { renderApp, testLibrary } from "../testing/app.fixture";
import { libraryNodes } from "../testing/bookmark.fixture";

vi.mock("solid-sonner", () => ({
	toast: { success: vi.fn(), error: vi.fn() },
	Toaster: () => null,
}));

afterEach(() => {
	cleanup();
});

const second = { ...testLibrary, id: "library-2", name: "Work" };

/** A server that keeps the libraries it is asked to create. */
function server(libraries: NormalLibrary[]) {
	return {
		listLibraries: async () => libraries,
		getLibraryTree: async (id) => ({
			library: libraries.find((library) => library.id === id) ?? testLibrary,
			nodes: libraryNodes.map((node) => ({ ...node, libraryId: id })),
		}),
		createLibrary: async ({ name }) => {
			const library = { ...second, name };
			libraries = [library, ...libraries];
			return { library, nodes: [] };
		},
	} satisfies Partial<AppCoreApi>;
}

const folder = () => screen.findByRole("list", { name: "Folder contents" });

describe("Addresses of libraries", () => {
	it("opens the first library, in place of the address that names none", async () => {
		const app = await renderApp({
			path: "/libraries",
			client: server([testLibrary, second]),
		});
		await folder();
		expect(app.history.location.href).toBe("/libraries/library");
		expect(app.history.length).toBe(1);
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("reports a list that cannot be read, and goes on once it can", async () => {
		const libraries = server([testLibrary]);
		let online = false;
		const app = await renderApp({
			path: "/libraries",
			client: {
				...libraries,
				listLibraries: async () => {
					if (!online) throw new Error("offline");
					return libraries.listLibraries();
				},
			},
		});
		const retry = await screen.findByRole("button", { name: "Retry" });
		expect(app.history.location.href).toBe("/libraries");
		online = true;
		fireEvent.click(retry);
		await folder();
		expect(app.history.location.href).toBe("/libraries/library");
		expect(app.history.length).toBe(1);
	});

	it("never switches to another library for a missing id", async () => {
		const app = await renderApp({
			path: "/libraries/deleted/somewhere?dialog=duplicates",
			client: server([testLibrary]),
		});
		await screen.findByText("Page not found");
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(app.history.location.href).toBe(
			"/libraries/deleted/somewhere?dialog=duplicates",
		);
	});

	it("leaves the folder behind when switching libraries", async () => {
		const app = await renderApp({
			path: "/libraries/library/dev",
			client: server([testLibrary, second]),
		});
		await folder();
		fireEvent.change(screen.getByLabelText("Library"), {
			target: { value: "library-2" },
		});
		await waitFor(() =>
			expect(app.history.location.href).toBe("/libraries/library-2"),
		);
	});

	it("keeps a bookmark being added while another folder is opened", async () => {
		const app = await renderApp({
			path: "/libraries/library/dev",
			client: server([testLibrary]),
		});
		await folder();
		fireEvent.click(screen.getByRole("button", { name: "Add" }));
		fireEvent.input(await screen.findByLabelText("Title (optional)"), {
			target: { value: "Half typed" },
		});
		app.history.push("/libraries/library/rust");
		await waitFor(() =>
			expect(
				screen.getByRole("heading", { current: "page" }).textContent,
			).toContain("Rust"),
		);
		expect(
			screen.getByLabelText<HTMLInputElement>("Title (optional)").value,
		).toBe("Half typed");
	});
});

describe("New library", () => {
	it("is where having none leads, and opens what it creates", async () => {
		const app = await renderApp({ path: "/libraries", client: server([]) });
		const name = await screen.findByRole("textbox", { name: "Library name" });
		expect(app.history.location.pathname).toBe("/libraries/new");
		expect(document.activeElement).toBe(name);
		expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
		fireEvent.input(name, { target: { value: " Reading " } });
		const create = screen.getByRole<HTMLButtonElement>("button", {
			name: "Create library",
		});
		await waitFor(() => expect(create.disabled).toBe(false));
		fireEvent.click(create);
		await waitFor(() =>
			expect(app.history.location.href).toBe("/libraries/library-2"),
		);
		expect(
			screen.getByRole<HTMLOptionElement>("option", { name: "Reading" }),
		).toBeTruthy();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("goes back to where it was opened from when cancelled", async () => {
		const app = await renderApp({
			path: "/libraries/library/dev",
			client: server([testLibrary]),
		});
		await folder();
		fireEvent.click(screen.getByRole("link", { name: "New library" }));
		fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
		await waitFor(() =>
			expect(app.history.location.href).toBe("/libraries/library/dev"),
		);
		await folder();
	});
});

describe("Import and export", () => {
	it("is a page about the open folder, with a way back to it", async () => {
		const app = await renderApp({
			path: "/libraries/library/dev",
			client: server([testLibrary]),
		});
		await folder();
		fireEvent.click(screen.getByRole("link", { name: "Import / Export" }));
		await screen.findByRole("heading", { name: "Import or export" });
		expect(app.history.location.href).toBe(
			"/libraries/library/transfer?folderId=dev",
		);
		const form = new URLSearchParams("outputFormat=json");
		app.history.push(`/libraries/library/transfer?folderId=dev&${form}`);
		fireEvent.click(
			await screen.findByRole("link", { name: "Back to bookmarks" }),
		);
		await folder();
		expect(app.history.location.href).toBe("/libraries/library/dev");
		expect(app.solidDiagnostics()).toEqual([]);
	});
});

it("does not widen a missing transfer folder to the whole library", async () => {
	const app = await renderApp({
		path: "/libraries/library/transfer?folderId=gone",
		client: server([testLibrary]),
	});
	await screen.findByRole("alert");
	expect(screen.queryByRole("button", { name: "Preview merge" })).toBeNull();
	expect(app.history.location.search).toContain("folderId=gone");
});
it("keeps the transfer address and form under library settings", async () => {
	const app = await renderApp({
		path: "/libraries/library/transfer?folderId=dev&direction=pull",
		client: server([testLibrary]),
	});
	const replacement = await screen.findByLabelText<HTMLInputElement>(
		"Replace destination contents within this scope",
	);
	fireEvent.click(replacement);
	fireEvent.click(screen.getByRole("button", { name: "Library settings" }));
	await screen.findByRole("dialog");
	expect(app.history.location.pathname).toBe("/libraries/library/transfer");
	expect(app.history.location.search).toContain("folderId=dev");
	expect(app.history.location.search).toContain("direction=pull");
	expect(replacement.checked).toBe(true);
});
