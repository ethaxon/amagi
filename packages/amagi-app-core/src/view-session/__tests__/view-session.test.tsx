// @vitest-environment happy-dom

import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@solidjs/testing-library";
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	RouterProvider,
} from "@tanstack/solid-router";
import { type } from "arktype";
import { NEVER } from "rxjs";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { SyncProfileDetailView } from "../../api-client";
import { createAppCoreDestroyRef } from "../../app/destroy-ref";
import { createMemoryStorageArea, type StorageArea } from "../../storage";
import {
	leftIn,
	renderApp,
	testLibrary,
	testSpoke,
} from "../../testing/app.fixture";
import { libraryNodes } from "../../testing/bookmark.fixture";
import {
	draftSchema,
	useDraft,
	useViewState,
	ViewSessionContext,
} from "../index";
import { ViewSessionService } from "../service";

afterEach(() => {
	cleanup();
});

interface Fields {
	title: string;
	note: string;
}

/** One form and one state on a page whose address names an item. */
async function renderForm(options: {
	area: StorageArea;
	path?: string;
	base?: Fields;
}) {
	const { area, path = "/item/1" } = options;
	const destroyRef = createAppCoreDestroyRef();
	onTestFinished(() => destroyRef.destroy());
	const session = new ViewSessionService({
		destroyRef,
		authService: {
			openLoginStorage: async () => ({ area, isCurrent: async () => true }),
			loginInvalidated$: NEVER,
		},
		resumes: true,
	});
	await session.open();

	const [key, setKey] = createSignal("edit");
	const [base, setBase] = createSignal(
		options.base ?? { title: "Old", note: "" },
	);
	let form!: ReturnType<typeof useDraft<Fields>>;
	let state!: ReturnType<typeof useViewState<string[]>>;
	function Form() {
		form = useDraft(() => ({
			key: key(),
			base: base(),
			schema: draftSchema({ title: "string", note: "string" }),
		}));
		state = useViewState(() => ({
			key: ["checked", key()],
			initial: [] as string[],
			schema: type("string[]"),
		}));
		return (
			<output>
				{JSON.stringify({ ...form.values(), checked: state[0]() })}
			</output>
		);
	}
	const root = createRootRoute({ component: Outlet });
	const history = createMemoryHistory({ initialEntries: [path] });
	const router = createRouter({
		history,
		routeTree: root.addChildren([
			createRoute({
				component: Form,
				getParentRoute: () => root,
				path: "/item/$id",
				staticData: { resume: true },
			}),
			createRoute({
				component: Form,
				getParentRoute: () => root,
				path: "/private/$id",
			}),
		]),
	});
	const view = render(() => (
		<ViewSessionContext value={session}>
			<RouterProvider router={router as never} />
		</ViewSessionContext>
	));
	await view.findByRole("status");
	const act = (action: () => void) => {
		action();
		flush();
	};
	return {
		view,
		history,
		kept: async () =>
			(await area.keys()).filter((name) => name.startsWith("entry.")),
		values: () =>
			JSON.parse(view.getByRole("status").textContent ?? "") as Fields & {
				checked: string[];
			},
		change: (patch: Partial<Fields>) => act(() => form.change(patch)),
		reset: () => act(() => form.reset()),
		check: (ids: string[]) => act(() => state[1](ids)),
		setKey: (next: string) => act(() => setKey(next)),
		setBase: (next: Fields) => act(() => setBase(next)),
	};
}

describe("what a page keeps", () => {
	it("survives component unmount without a route exit", async () => {
		const area = createMemoryStorageArea();
		const form = await renderForm({ area });
		form.change({ note: "typed" });
		form.check(["a"]);
		expect(form.values()).toEqual({
			title: "Old",
			note: "typed",
			checked: ["a"],
		});

		const left = await leftIn(area);
		form.view.unmount();
		expect(await form.kept()).toHaveLength(2);

		const elsewhere = await renderForm({
			area: await leftIn(left),
			path: "/item/2",
		});
		expect(elsewhere.values()).toEqual({ title: "Old", note: "", checked: [] });
		elsewhere.view.unmount();

		const reopened = await renderForm({ area: left });
		expect(reopened.values()).toEqual({
			title: "Old",
			note: "typed",
			checked: ["a"],
		});
		reopened.view.unmount();
		expect(await reopened.kept()).toHaveLength(2);
	});

	it("starts over when the address names another item", async () => {
		const area = createMemoryStorageArea();
		const form = await renderForm({ area });
		form.change({ note: "typed" });
		form.check(["a"]);
		form.history.push("/item/2");
		await waitFor(() =>
			expect(form.values()).toEqual({ title: "Old", note: "", checked: [] }),
		);
		expect(await form.kept()).toEqual([]);
	});

	it("never reaches the host from a page that does not allow it", async () => {
		const area = createMemoryStorageArea();
		const form = await renderForm({ area, path: "/private/1" });
		form.change({ note: "secret" });
		form.check(["secret"]);
		expect(form.values().note).toBe("secret");
		expect(await form.kept()).toEqual([]);
		form.history.push("/private/2");
		await waitFor(() => expect(form.values().note).toBe(""));
	});
});

describe("useDraft", () => {
	it("rejects a malformed field while restoring another resource in the same match", async () => {
		const area = createMemoryStorageArea();
		const first = await renderForm({ area });
		first.change({ title: "Typed" });
		first.check(["a"]);
		const left = await leftIn(area);
		first.view.unmount();
		const key = (await first.kept()).find((key) => !key.includes("checked"));
		if (!key) throw new Error("Missing draft");
		const entry = await left.getJson<object>(key);
		await left.setJson(key, {
			...entry,
			value: { base: { title: "Old", note: "" }, changes: { title: 5 } },
		});
		const reopened = await renderForm({ area: left });
		expect(reopened.values()).toEqual({
			title: "Old",
			note: "",
			checked: ["a"],
		});
		expect(await reopened.kept()).not.toContain(key);
	});

	it("drops a restored edit when the server changed the same field", async () => {
		const area = createMemoryStorageArea();
		const form = await renderForm({ area });
		form.change({ title: "Mine", note: "typed" });
		const left = await leftIn(area);
		form.view.unmount();
		const reopened = await renderForm({
			area: left,
			base: { title: "Theirs", note: "" },
		});
		expect(reopened.values()).toMatchObject({ title: "Theirs", note: "typed" });
	});

	it("keeps what is typed while the saved values move on around it", async () => {
		const area = createMemoryStorageArea();
		const form = await renderForm({ area });
		form.change({ title: "Mine", note: "typed" });
		form.setBase({ title: "Mine", note: "" });
		expect(form.values()).toMatchObject({ title: "Mine", note: "typed" });
		form.reset();
		expect(form.values()).toMatchObject({ title: "Mine", note: "" });
		expect(await form.kept()).toEqual([]);
	});

	it("starts over for another item and does not bring the first one back", async () => {
		const area = createMemoryStorageArea();
		const form = await renderForm({ area });
		form.change({ note: "typed" });
		form.setKey("other");
		expect(form.values().note).toBe("");
		expect(await form.kept()).toEqual([]);
		form.setKey("edit");
		expect(form.values().note).toBe("");
	});
});

async function pagesIn(area: StorageArea) {
	const key = (await area.keys()).find((key) => key.endsWith(".session"));
	return key && (await area.getJson<{ pages: string[] }>(key))?.pages;
}
describe("pages a host may reopen", () => {
	it("reopens the library page, and withholds the vault and its searches", async () => {
		const area = createMemoryStorageArea();
		const { history } = await renderApp({
			path: "/libraries/library?nodeId=book",
			viewSession: area,
		});
		const library = "/libraries/library?nodeId=book";
		await waitFor(async () => expect(await pagesIn(area)).toEqual([library]));
		history.push("/search?q=mail");
		await waitFor(async () =>
			expect(await pagesIn(area)).toEqual([library, "/search?q=mail"]),
		);
		history.replace("/search?q=secret&includeVault=true");
		await waitFor(async () => expect(await pagesIn(area)).toEqual([library]));
		history.push("/vault");
		await waitFor(() => expect(history.location.pathname).toBe("/vault"));
		expect(await pagesIn(area)).toEqual([library]);
	});

	it("restores peer metadata only for the current transfer and releases it after saving", async () => {
		const area = createMemoryStorageArea();
		const path = "/libraries/library/transfer?peerId=client-1";
		const peer = {
			...testSpoke.syncPeers[0],
			spokeName: "Laptop",
			spokeType: "desktop",
			platform: "macos",
			trustLevel: "standard",
		} as const;
		const updatePeer = vi.fn(async () => {});
		const client = {
			listSyncPeers: async () => [peer, { ...peer, id: "client-2" }],
			updatePeer,
		};
		const name = () => screen.findByLabelText<HTMLInputElement>("Peer name");
		await renderApp({ path, viewSession: area, client });
		fireEvent.input(await name(), { target: { value: "Draft name" } });
		await waitFor(async () =>
			expect((await area.keys()).join()).toContain("peer-metadata"),
		);
		const left = await leftIn(area);
		cleanup();
		const second = await renderApp({ viewSession: left, client });
		expect((await name()).value).toBe("Draft name");
		fireEvent.submit((await name()).form!);
		await waitFor(() =>
			expect(updatePeer).toHaveBeenCalledWith(
				expect.objectContaining({
					peerId: "client-1",
					input: expect.objectContaining({ name: "Draft name" }),
				}),
			),
		);
		await waitFor(async () =>
			expect((await left.keys()).join()).not.toContain("peer-metadata"),
		);
		fireEvent.input(await name(), { target: { value: "Unrelated change" } });
		await waitFor(async () =>
			expect((await left.keys()).join()).toContain("peer-metadata"),
		);
		second.history.push("/libraries/library/transfer?peerId=client-2");
		await waitFor(async () =>
			expect((await left.keys()).join()).not.toContain("peer-metadata"),
		);
		expect((await name()).value).toBe(peer.displayName);
		expect(second.solidDiagnostics()).toEqual([]);
	});
	it("puts back an unfinished edit of the bookmark the address names", async () => {
		const area = createMemoryStorageArea();
		const path = "/libraries/library/rust?nodeId=book";
		const first = await renderApp({ path, viewSession: area });
		fireEvent.input(await screen.findByLabelText("Title"), {
			target: { value: "Half done" },
		});
		await waitFor(async () =>
			expect(JSON.stringify(await area.keys())).toContain("edit"),
		);
		const left = await leftIn(area);
		cleanup();
		expect((await area.keys()).join()).toContain("edit");

		const second = await renderApp({ viewSession: left });
		expect(second.history.location.href).toBe(path);
		const title = await screen.findByLabelText<HTMLInputElement>("Title");
		expect(title.value).toBe("Half done");
		fireEvent.click(screen.getByRole("button", { name: "Close details" }));
		await waitFor(async () =>
			expect(JSON.stringify(await left.keys())).not.toContain("edit"),
		);
		expect(first.solidDiagnostics()).toEqual([]);
		expect(second.solidDiagnostics()).toEqual([]);
	});

	it("keeps capture across ordinary navigation and popup restoration, then clears it on entering Vault", async () => {
		const area = createMemoryStorageArea();
		const first = await renderApp({
			viewSession: area,
			path: "/sync/new",
			captureRequest: async () => ({ url: "https://example.org", title: "A" }),
		});
		const title = await screen.findByLabelText<HTMLInputElement>("Title");
		fireEvent.input(title, { target: { value: "Revised title" } });
		const folder = () => screen.getByLabelText<HTMLSelectElement>("Folder");
		await waitFor(() => expect(folder().disabled).toBe(false));
		fireEvent.change(folder(), { target: { value: "rust" } });
		await waitFor(() => expect(folder().value).toBe("rust"));
		const key = (await area.keys()).find((key) =>
			key.includes("capture.activeTask"),
		);
		if (!key) throw new Error("Missing active task");
		const taskId = (await area.getJson<{ value: { id: string } }>(key))?.value
			.id;
		expect(taskId).toEqual(expect.any(String));
		await waitFor(async () => {
			expect(await pagesIn(area)).toEqual(["/sync/new"]);
			expect(await area.getJson(key)).toMatchObject({
				value: {
					id: taskId,
					revision: 2,
					draft: { title: "Revised title", target: { folderId: "rust" } },
				},
			});
		});
		first.history.push("/client-settings");
		await waitFor(async () =>
			expect((await pagesIn(area))?.at(-1)).toBe("/client-settings"),
		);
		expect(screen.getByRole("dialog", { name: "Capture" })).toBeTruthy();
		const left = await leftIn(area);
		expect(first.solidDiagnostics()).toEqual([]);
		cleanup();
		const next = await renderApp({ viewSession: left });
		expect(
			(await screen.findByLabelText<HTMLInputElement>("Title")).value,
		).toBe("Revised title");
		await waitFor(() =>
			expect(screen.getByLabelText<HTMLSelectElement>("Folder").value).toBe(
				"rust",
			),
		);
		fireEvent.input(screen.getByLabelText("Title"), {
			target: { value: "After reopening" },
		});
		await waitFor(async () =>
			expect(await left.getJson(key)).toMatchObject({
				value: { id: taskId, revision: 3, draft: { title: "After reopening" } },
			}),
		);
		next.history.push("/vault");
		await waitFor(() =>
			expect(screen.queryByRole("dialog", { name: "Capture" })).toBeNull(),
		);
		await waitFor(async () =>
			expect((await left.keys()).join()).not.toContain("capture"),
		);
		next.history.back();
		await waitFor(() =>
			expect(next.history.location.pathname).toBe("/client-settings"),
		);
		expect(screen.queryByRole("dialog", { name: "Capture" })).toBeNull();
		expect(next.solidDiagnostics()).toEqual([]);
	});

	it("clears the independent capture when an ordinary search includes Vault", async () => {
		const area = createMemoryStorageArea();
		const app = await renderApp({
			path: "/search",
			viewSession: area,
			captureRequest: async () => ({
				url: "https://ordinary.example/",
				title: "A",
			}),
		});
		await screen.findByRole("dialog", { name: "Capture" });
		app.history.replace("/search?includeVault=true");
		await waitFor(() =>
			expect(screen.queryByRole("dialog", { name: "Capture" })).toBeNull(),
		);
		expect((await area.keys()).join()).not.toContain("capture");
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("shows a transient capture without persisting it on a private page", async () => {
		const area = createMemoryStorageArea();
		const request = Promise.withResolvers<{ url: string; title: string }>();
		const app = await renderApp({
			path: "/vault",
			viewSession: area,
			captureRequest: () => request.promise,
		});
		await screen.findByRole("button", { name: "New vault" });
		request.resolve({
			url: "https://private.example/",
			title: "Private capture",
		});
		const title = await screen.findByLabelText<HTMLInputElement>("Title");
		expect(title.value).toBe("Private capture");
		fireEvent.input(title, { target: { value: "Private edit" } });
		await waitFor(() => expect(title.value).toBe("Private edit"));
		expect((await area.keys()).join()).not.toContain("capture");
		expect(await pagesIn(area)).toEqual([]);
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("releases an edit when navigating to the capture page, including at startup", async () => {
		const area = createMemoryStorageArea();
		const path = "/libraries/library/rust?nodeId=book";
		await renderApp({ path, viewSession: area });
		fireEvent.input(await screen.findByLabelText("Title"), {
			target: { value: "Half done" },
		});
		await waitFor(async () =>
			expect(JSON.stringify(await area.keys())).toContain("edit"),
		);
		const left = await leftIn(area);
		cleanup();

		const { history } = await renderApp({
			path: "/capture",
			viewSession: left,
		});
		await screen.findByRole("heading", { level: 1 });
		await waitFor(async () =>
			expect(JSON.stringify(await left.keys())).not.toContain("edit"),
		);
		expect(await pagesIn(left)).toEqual([path]);
		history.back();
		await waitFor(() =>
			expect(screen.getByLabelText<HTMLInputElement>("Title").value).toBe(
				"The Rust Book",
			),
		);
	});
	it("puts back what was checked in a folder, and how far it was scrolled", async () => {
		const area = createMemoryStorageArea();
		const path = "/libraries/library/rust";
		await renderApp({ path, viewSession: area });
		const list = await screen.findByRole("list", { name: "Folder contents" });
		const scroller = list.parentElement as HTMLElement;
		scroller.scrollTop = 120;
		fireEvent.scroll(scroller);
		fireEvent.click(
			screen.getAllByRole("checkbox", { name: /^Select (?!all)/ })[0],
		);
		await waitFor(async () => {
			const kept = JSON.stringify(await area.keys());
			expect(kept).toContain("checked");
			expect(kept).toContain("scroll");
		});
		const left = await leftIn(area);
		cleanup();

		const app = await renderApp({ viewSession: left });
		const restored = await screen.findByRole("list", {
			name: "Folder contents",
		});
		expect(
			screen
				.getAllByRole<HTMLInputElement>("checkbox", { name: /^Select (?!all)/ })
				.map((box) => box.checked)[0],
		).toBe(true);
		await waitFor(() => expect(restored.parentElement?.scrollTop).toBe(120));
		app.history.push("/libraries/library");
		await waitFor(() =>
			expect(
				screen.getByRole("list", { name: "Folder contents" }).parentElement
					?.scrollTop,
			).toBe(0),
		);
		expect(app.solidDiagnostics()).toEqual([]);
	});
});

describe("a library named by the address", () => {
	it("asks for its tree without waiting for the list", async () => {
		let answerList = () => {};
		const getLibraryTree = vi.fn(async () => ({
			library: testLibrary,
			nodes: libraryNodes,
		}));
		await renderApp({
			path: "/libraries/library",
			client: {
				listLibraries: () =>
					new Promise((resolve) => {
						answerList = () => resolve([testLibrary]);
					}),
				getLibraryTree,
			},
		});
		await waitFor(() =>
			expect(getLibraryTree).toHaveBeenCalledExactlyOnceWith("library"),
		);
		expect(screen.queryByRole("list", { name: "Folder contents" })).toBeNull();
		answerList();
		await screen.findByRole("list", { name: "Folder contents" });
		expect(getLibraryTree).toHaveBeenCalledTimes(1);
	});
});

const syncProfile = {
	id: "profile",
	name: "P",
	mode: "manual",
	scheduleIntervalMinutes: null,
	defaultDirection: "bidirectional",
	conflictPolicy: "manual",
	enabled: true,
	rules: [],
	targets: [],
} satisfies SyncProfileDetailView;

it.each([
	["/sync", "/sync/profile"],
	["/libraries", "/libraries/library"],
])("keeps a capture that arrives while %s picks its page", async (path, page) => {
	const area = createMemoryStorageArea();
	const slowly = async <T,>(value: T) => {
		await new Promise((resolve) => setTimeout(resolve, 50));
		return value;
	};
	const { history } = await renderApp({
		path,
		viewSession: area,
		captureRequest: async () => ({ url: "https://example.org", title: "A" }),
		client: {
			listSyncProfiles: () => slowly([syncProfile]),
			listLibraries: () => slowly([testLibrary]),
		},
	});
	expect((await screen.findByLabelText<HTMLInputElement>("Title")).value).toBe(
		"A",
	);
	await waitFor(() => expect(history.location.pathname).toBe(page));
	// Nothing on the way there counts as a page someone opened.
	await waitFor(async () => expect(await pagesIn(area)).toEqual([page]));
	expect(screen.getByRole("dialog", { name: "Capture" })).toBeTruthy();
});

it("opens a capture without waiting for the page below to be chosen", async () => {
	const area = createMemoryStorageArea();
	const profiles = Promise.withResolvers<SyncProfileDetailView[]>();
	const { history } = await renderApp({
		path: "/sync",
		viewSession: area,
		captureRequest: async () => ({ url: "https://example.org", title: "A" }),
		client: { listSyncProfiles: () => profiles.promise },
	});
	const title = await screen.findByLabelText<HTMLInputElement>("Title");
	fireEvent.input(title, { target: { value: "Typed early" } });
	await waitFor(async () => {
		const key = (await area.keys()).find((key) => key.includes("capture"));
		expect(await area.getJson(key ?? "")).toMatchObject({
			value: { draft: { title: "Typed early" } },
		});
	});
	profiles.resolve([syncProfile]);
	await waitFor(() => expect(history.location.pathname).toBe("/sync/profile"));
	await waitFor(async () =>
		expect(await pagesIn(area)).toEqual(["/sync/profile"]),
	);
	expect(screen.getByLabelText<HTMLInputElement>("Title").value).toBe(
		"Typed early",
	);
});

it("keeps the folder under library dialogs and drops its draft when entering Vault", async () => {
	const area = createMemoryStorageArea();
	const app = await renderApp({
		path: "/libraries/library/rust?nodeId=book&unlisted=opaque#frag",
		viewSession: area,
	});
	fireEvent.input(await screen.findByLabelText("Title"), {
		target: { value: "Unsent" },
	});
	await waitFor(async () =>
		expect((await area.keys()).join()).toContain("edit"),
	);
	expect(await pagesIn(area)).toEqual(["/libraries/library/rust?nodeId=book"]);
	fireEvent.click(screen.getByRole("button", { name: "Library settings" }));
	await screen.findByRole("dialog");
	expect(app.history.location.pathname).toBe("/libraries/library/rust");
	app.history.push("/vault");
	await screen.findByRole("heading", { name: "Vault", level: 1 });
	await waitFor(async () =>
		expect((await area.keys()).join()).not.toContain("edit"),
	);
});
