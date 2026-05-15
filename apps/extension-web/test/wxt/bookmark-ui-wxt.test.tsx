import { BookmarkManager } from "@ethaxon/amagi-bookmark-ui";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
	loadExtensionBookmarkTree,
	requestDashboard,
} from "../../src/ui/options";

describe("extension bookmark UI shell", () => {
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
});

function jsonResponse(value: unknown): Response {
	return new Response(JSON.stringify(value), {
		status: 200,
		headers: { "content-type": "application/json" },
	});
}
