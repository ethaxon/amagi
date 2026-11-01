// @vitest-environment happy-dom

import { fireEvent, screen, waitFor, within } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
	AppCoreApi,
	AppCoreEnrichNodeResponse,
	AppCoreNativeResourceGrant,
} from "../api-client";
import type { BookmarkMetadata } from "../bookmarks/metadata";
import { renderApp, testLibrary } from "../testing/app.fixture";
import { bookmarkNode, libraryNodes } from "../testing/bookmark.fixture";
import {
	ASSET_ID,
	createFixtureResourceGrant,
} from "../testing/resource-grant.fixture";

const meta: BookmarkMetadata = {
	description: null,
	tags: [],
	starred: false,
	readingState: null,
	pageTitle: null,
	canonicalUrl: null,
	faviconAssetId: null,
};

const PAGE = "/libraries/library/rust?nodeId=book";

/** What the stubbed observer reports about every element it watches. */
let inView = true;
const watched = new Set<(visible: boolean) => void>();

beforeEach(() => {
	inView = true;
	vi.spyOn(URL, "createObjectURL");
	vi.stubGlobal(
		"IntersectionObserver",
		class {
			private readonly elements = new Map<
				Element,
				(visible: boolean) => void
			>();
			constructor(
				private readonly callback: (
					entries: { isIntersecting: boolean; target: Element }[],
					observer: unknown,
				) => void,
			) {}
			observe(target: Element) {
				const report = (isIntersecting: boolean) =>
					this.callback([{ isIntersecting, target }], this);
				this.elements.set(target, report);
				watched.add(report);
				queueMicrotask(() => {
					if (watched.has(report)) {
						report(inView);
					}
				});
			}
			unobserve(target: Element) {
				const report = this.elements.get(target);
				if (report) {
					this.elements.delete(target);
					watched.delete(report);
				}
			}
			disconnect() {
				for (const report of this.elements.values()) {
					watched.delete(report);
				}
				this.elements.clear();
			}
		},
	);
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	watched.clear();
});

/** A library whose "book" answers lookups like the server would. */
function library(
	initial: Partial<BookmarkMetadata> = {},
	found: Partial<AppCoreEnrichNodeResponse["fetched"]> = {},
) {
	const book = bookmarkNode({
		id: "book",
		parentId: "rust",
		title: "The Rust Book",
		url: "https://doc.rust-lang.org/book/",
		meta: { ...meta, ...initial },
	});
	const fetched: AppCoreEnrichNodeResponse["fetched"] = {
		pageTitle: "The Rust Programming Language",
		description: "Official guide",
		canonicalUrl: "https://doc.rust-lang.org/stable/book/",
		faviconAssetId: ASSET_ID,
		faviconError: null,
		...found,
	};
	const enrichNode = vi.fn<AppCoreApi["enrichNode"]>(async (_nodeId, input) => {
		const before = book.meta ?? meta;
		book.meta = {
			...before,
			pageTitle: fetched.pageTitle,
			canonicalUrl: fetched.canonicalUrl,
			faviconAssetId: fetched.faviconAssetId,
			description:
				before.description && !input?.overwriteDescription
					? before.description
					: fetched.description,
		};
		return { node: structuredClone(book), fetched };
	});
	let grantNumber = 0;
	const client = {
		enrichNode,
		getLibraryTree: async () => ({
			library: testLibrary,
			nodes: [
				...libraryNodes.map((node) =>
					node.id === "book" ? structuredClone(book) : node,
				),
				bookmarkNode({
					id: "manual",
					parentId: "rust",
					title: "The Manual",
					url: "https://manual.example/",
				}),
			],
		}),
		issueResourceGrant: vi.fn<AppCoreApi["issueResourceGrant"]>(async () =>
			createFixtureResourceGrant({ signatureByte: 7 + grantNumber++ }),
		),
	} satisfies Partial<AppCoreApi>;
	return client;
}

const fetchButton = () =>
	screen.findByRole<HTMLButtonElement>("button", { name: "Fetch page info" });

const pageInfo = async () =>
	within(await screen.findByRole("region", { name: "Page info" }));

const bookRow = () => screen.findByRole("button", { name: /^The Rust Book/ });

describe("Fetch page info", () => {
	it("shows what the page says and offers its title", async () => {
		const client = library();
		const app = await renderApp({ path: PAGE, client });
		fireEvent.click(await fetchButton());
		const section = await pageInfo();
		expect(await section.findByText("Page info fetched.")).toBeTruthy();
		expect(client.enrichNode).toHaveBeenCalledExactlyOnceWith("book", {
			overwriteDescription: false,
			fetchFavicon: true,
		});
		expect(section.getByText("The Rust Programming Language")).toBeTruthy();
		expect(
			section.getByText("https://doc.rust-lang.org/stable/book/").className,
		).toContain("font-mono");
		await waitFor(() =>
			expect(screen.getByLabelText<HTMLTextAreaElement>("Notes").value).toBe(
				"Official guide",
			),
		);

		fireEvent.click(section.getByRole("button", { name: "Use as title" }));
		const title = screen.getByLabelText<HTMLInputElement>("Title");
		await waitFor(() =>
			expect(title.value).toBe("The Rust Programming Language"),
		);
		expect(document.activeElement).toBe(title);
		expect(section.queryByRole("button", { name: "Use as title" })).toBeNull();
		expect(screen.getByRole("button", { name: "Save changes" })).toBeTruthy();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("does not offer a title the bookmark already has", async () => {
		await renderApp({
			path: PAGE,
			client: library({ pageTitle: "The Rust Book" }),
		});
		await fetchButton();
		expect(screen.queryByRole("button", { name: "Use as title" })).toBeNull();
	});

	it("keeps written notes unless asked to replace them", async () => {
		const client = library({ description: "Mine" });
		await renderApp({ path: PAGE, client });
		fireEvent.click(await fetchButton());
		expect(await screen.findByText(/Your notes were kept/)).toBeTruthy();
		const notes = screen.getByLabelText<HTMLTextAreaElement>("Notes");
		expect(notes.value).toBe("Mine");

		fireEvent.click(
			screen.getByRole("checkbox", {
				name: "Replace notes with the page description",
			}),
		);
		fireEvent.click(await fetchButton());
		await waitFor(() => expect(notes.value).toBe("Official guide"));
		expect(client.enrichNode).toHaveBeenLastCalledWith("book", {
			overwriteDescription: true,
			fetchFavicon: true,
		});
	});

	it("waits until typed notes are saved, so that none are lost", async () => {
		const client = library();
		await renderApp({ path: PAGE, client });
		fireEvent.input(await screen.findByLabelText("Notes"), {
			target: { value: "Typing" },
		});
		expect(
			await screen.findByText(/Save or discard the changed address or notes/),
		).toBeTruthy();
		expect((await fetchButton()).disabled).toBe(true);
	});

	it("locks notes while the page is being read", async () => {
		const client = library();
		client.enrichNode.mockReturnValue(new Promise(() => {}));
		await renderApp({ path: PAGE, client });
		fireEvent.click(await fetchButton());
		const pending = await screen.findByRole<HTMLButtonElement>("button", {
			name: "Fetching…",
		});
		expect(pending.disabled).toBe(true);
		expect(screen.getByLabelText<HTMLTextAreaElement>("Notes").disabled).toBe(
			true,
		);
		// The page can be slow; the rest of the library stays usable.
		const title = screen.getByLabelText<HTMLInputElement>("Title");
		fireEvent.input(title, { target: { value: "Renamed" } });
		await waitFor(() =>
			expect(
				screen.getByRole<HTMLButtonElement>("button", { name: "Save changes" })
					.disabled,
			).toBe(true),
		);
		fireEvent.click(await screen.findByRole("button", { name: /^The Manual/ }));
		await waitFor(() =>
			expect(screen.getByLabelText<HTMLInputElement>("Title").value).toBe(
				"The Manual",
			),
		);
		expect((await fetchButton()).disabled).toBe(false);
	});

	it("says when the page icon was not saved", async () => {
		await renderApp({
			path: PAGE,
			client: library(
				{},
				{ faviconAssetId: null, faviconError: "unsupported_content_type" },
			),
		});
		fireEvent.click(await fetchButton());
		expect(await screen.findByText("Page info fetched.")).toBeTruthy();
		expect(
			screen.getByText(
				"The page icon was not saved: it is not a supported image.",
			),
		).toBeTruthy();
	});

	it.each([
		["enrichment_url_blocked", /only looks up public web addresses/],
		["enrichment_fetch_failed", /could not be reached/],
		["something_else", /raw message/],
	])("explains %s", async (code, text) => {
		const client = library();
		client.enrichNode.mockRejectedValue(
			Object.assign(new Error("raw message"), { code }),
		);
		await renderApp({ path: PAGE, client });
		fireEvent.click(await fetchButton());
		const alert = await screen.findByRole("alert");
		expect(alert.textContent).toMatch(text);
		expect((await fetchButton()).disabled).toBe(false);
	});

	it("is not offered for folders", async () => {
		await renderApp({
			path: "/libraries/library?nodeId=rust",
			client: library(),
		});
		await screen.findByRole("region", { name: "Details" });
		expect(screen.queryByRole("region", { name: "Page info" })).toBeNull();
	});

	it("never looks up a vault bookmark, nor loads its icon", async () => {
		const client = library();
		const vault = { ...testLibrary, id: "vault-1", kind: "vault" as const };
		const app = await renderApp({
			path: "/vault/libraries/vault-1?nodeId=secret",
			client: {
				...client,
				listVaultLibraries: async () => [
					{
						...vault,
						unlocked: true,
						unlockSessionId: "session-1",
						expiresAt: Temporal.Now.instant()
							.add({ minutes: 10 })
							.toString({ fractionalSecondDigits: 3 }),
						authMethod: "webauthn",
					},
				],
				getLibraryTree: async () => ({
					library: vault,
					nodes: [
						bookmarkNode({
							id: "root",
							parentId: null,
							nodeType: "folder",
							title: "Private",
						}),
						bookmarkNode({
							id: "secret",
							title: "Secret plan",
							url: "https://secret.example/",
							meta: { ...meta, faviconAssetId: ASSET_ID },
						}),
					],
				}),
			},
		});
		expect(
			await screen.findByText(
				"External page lookup is disabled for Vault bookmarks to keep private URLs off the network.",
			),
		).toBeTruthy();
		expect(
			screen.queryByRole("button", { name: "Fetch page info" }),
		).toBeNull();
		expect(client.enrichNode).not.toHaveBeenCalled();
		expect(client.issueResourceGrant).not.toHaveBeenCalled();
		expect(document.querySelector("img")).toBeNull();
		expect(app.solidDiagnostics()).toEqual([]);
	});
});

describe("Native signed page icons", () => {
	it("derives native signed image URLs with one primary grant across views, without blob URLs", async () => {
		let deliver: (grant: AppCoreNativeResourceGrant) => void = () => {};
		const client = library({ faviconAssetId: ASSET_ID });
		client.issueResourceGrant.mockReturnValue(
			new Promise((resolve) => {
				deliver = resolve;
			}),
		);
		const app = await renderApp({ path: PAGE, client });
		const row = await bookRow();
		await waitFor(() => expect(client.issueResourceGrant).toHaveBeenCalled());
		expect(row.querySelector(".icon-tile")?.textContent).toBe("D");

		deliver(createFixtureResourceGrant());
		await waitFor(() => {
			expect(document.querySelectorAll("img").length).toBe(2);
			const image = row.querySelector("img");
			expect(image?.getAttribute("src")).toContain(
				`/api/v1/assets/${ASSET_ID}?resource_token=`,
			);
			expect(image?.getAttribute("crossorigin")).toBe("anonymous");
			expect(image?.getAttribute("referrerpolicy")).toBe("no-referrer");
		});
		const images = [...document.querySelectorAll("img")];
		expect(images.length).toBe(2);
		for (const image of images) {
			const parsed = new URL(image.getAttribute("src") ?? "");
			expect(parsed.pathname).toBe(`/api/v1/assets/${ASSET_ID}`);
			expect(parsed.searchParams.get("resource_token")).toBeTruthy();
		}
		expect(client.issueResourceGrant).toHaveBeenCalledTimes(1);
		expect(URL.createObjectURL).not.toHaveBeenCalled();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("keeps the monogram when grant issuance fails", async () => {
		const client = library({ faviconAssetId: ASSET_ID });
		client.issueResourceGrant.mockRejectedValue(
			Object.assign(new Error("unauthorized"), { status: 401 }),
		);
		await renderApp({ path: PAGE, client });
		const row = await bookRow();
		await waitFor(() => expect(client.issueResourceGrant).toHaveBeenCalled());
		expect(row.querySelector(".icon-tile")?.textContent).toBe("D");
		expect(document.querySelector("img")).toBeNull();
	});

	it("forces one grant renewal retry on initial image error, then falls back to the monogram", async () => {
		const client = library({ faviconAssetId: ASSET_ID });
		await renderApp({ path: PAGE, client });
		const row = await bookRow();
		const firstImage = await waitFor(() => {
			const found = row.querySelector("img");
			if (!found) {
				throw new Error("no image yet");
			}
			return found;
		});
		const firstSrc = firstImage.getAttribute("src");
		expect(client.issueResourceGrant).toHaveBeenCalledTimes(1);

		// First error forces a fresh primary grant and mounts a new <img>.
		fireEvent.error(firstImage);
		const retriedImage = await waitFor(() => {
			const found = row.querySelector("img");
			if (!found || found.getAttribute("src") === firstSrc) {
				throw new Error("waiting for renewed image");
			}
			return found;
		});
		expect(client.issueResourceGrant).toHaveBeenCalledTimes(2);

		// Second error falls back to the monogram without infinite retries.
		fireEvent.error(retriedImage);
		await waitFor(() =>
			expect(row.querySelector(".icon-tile")?.textContent).toBe("D"),
		);
		expect(row.querySelector("img")).toBeNull();
		expect(client.issueResourceGrant).toHaveBeenCalledTimes(2);
	});

	it("derives nothing until a row nears the viewport", async () => {
		inView = false;
		const client = library({ faviconAssetId: ASSET_ID });
		await renderApp({ path: PAGE, client });
		const row = await bookRow();
		await waitFor(() => expect(watched.size).toBeGreaterThan(0));
		expect(client.issueResourceGrant).not.toHaveBeenCalled();
		for (const report of watched) {
			report(true);
		}
		await waitFor(() => expect(row.querySelector("img")).toBeTruthy());
		expect(client.issueResourceGrant).toHaveBeenCalledTimes(1);
	});

	it("leads search results with a signed native asset URL", async () => {
		const client = library({ faviconAssetId: ASSET_ID });
		const { nodes } = await client.getLibraryTree();
		const node = nodes.find((entry) => entry.id === "book");
		if (!node) {
			throw new Error("missing");
		}
		await renderApp({
			path: "/search?q=rust",
			client: {
				...client,
				searchBookmarks: async () => ({
					items: [
						{
							node,
							libraryKind: "normal" as const,
							libraryName: "Daily library",
							path: [],
						},
					],
					totalCount: 1,
					nextCursor: null,
				}),
			},
		});
		const link = await screen.findByRole("link", { name: /The Rust Book/ });
		await waitFor(() =>
			expect(link.querySelector("img")?.getAttribute("src")).toContain(
				`/api/v1/assets/${ASSET_ID}?resource_token=`,
			),
		);
		expect(URL.createObjectURL).not.toHaveBeenCalled();
	});
});
