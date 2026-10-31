import type { BookmarkTransferNode } from "../../sync/peer-tree";
import { LocalNodeType } from "../../sync/protocol";
export function serializeNetscapeBookmarks(
	nodes: BookmarkTransferNode[],
): string {
	const lines = [
		"<!DOCTYPE NETSCAPE-Bookmark-file-1>",
		'<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
		"<TITLE>Bookmarks</TITLE>",
		"<H1>Bookmarks</H1>",
		"<DL><p>",
	];
	serializeNodes(nodes, 1, lines);
	lines.push("</DL><p>");
	return `${lines.join("\n")}\n`;
}

export function parseNetscapeBookmarksForWeb(
	html: string,
): BookmarkTransferNode[] {
	const document = new DOMParser().parseFromString(html, "text/html");
	// A rootless export can have one empty favorites DL followed by loose links.
	// Count entries across the document so no partial tree can authorize a replacement.
	const remaining = new Set(document.querySelectorAll("dl,dt,a,h3,hr"));
	const root = document.body.querySelector(":scope > dt")
		? document.body
		: document.body.querySelector("dl");
	if (!root)
		throw new Error("bookmark HTML must contain a list or top-level entries");
	const nodes = parseEntries(root, remaining, true);
	if (remaining.size)
		throw new Error("bookmark HTML contains entries outside the bookmark tree");
	return nodes;
}

function serializeNodes(
	nodes: BookmarkTransferNode[],
	depth: number,
	lines: string[],
): void {
	const indent = "    ".repeat(depth);
	for (const node of nodes) {
		if (node.nodeType === LocalNodeType.Folder) {
			const role =
				depth === 1 && node.folderRole === "toolbar"
					? ' PERSONAL_TOOLBAR_FOLDER="true"'
					: "";
			lines.push(
				`${indent}<DT><H3${role}>${escapeHtmlText(node.title)}</H3></DT>`,
			);
			lines.push(`${indent}<DL><p>`);
			serializeNodes(node.children, depth + 1, lines);
			lines.push(`${indent}</DL><p>`);
			continue;
		}
		if (node.nodeType === LocalNodeType.Bookmark) {
			lines.push(
				`${indent}<DT><A HREF="${escapeHtmlAttribute(node.url ?? "")}">${escapeHtmlText(node.title)}</A></DT>`,
			);
			continue;
		}
		lines.push(`${indent}<DT><HR></DT>`);
	}
}

function parseEntries(
	container: Element,
	remaining: Set<Element>,
	topLevel = false,
): BookmarkTransferNode[] {
	remaining.delete(container);
	const nodes: BookmarkTransferNode[] = [];
	const children = Array.from(container.children);
	for (let index = 0; index < children.length; index += 1) {
		const child = children[index];
		const tagName = child.tagName.toLowerCase();
		if (tagName !== "dt" && tagName !== "hr") {
			continue;
		}
		const heading = child.querySelector("h3");
		if (heading) {
			remaining.delete(heading);
			const nested =
				child.querySelector(":scope > dl") ??
				(children[index + 1]?.tagName.toLowerCase() === "dl"
					? children[index + 1]
					: null);
			if (nested === children[index + 1]) {
				index += 1;
			}
			nodes.push({
				nodeType: LocalNodeType.Folder,
				title: textContent(heading),
				...(topLevel &&
				heading.getAttribute("personal_toolbar_folder")?.toLowerCase() ===
					"true"
					? { folderRole: "toolbar" as const }
					: {}),
				url: null,
				children: nested ? parseEntries(nested, remaining) : [],
			});
		}
		const anchor = !heading && child.querySelector("a");
		if (anchor) {
			remaining.delete(anchor);
			const url = anchor.getAttribute("href")?.trim() ?? "";
			if (!url) {
				throw new Error("bookmark HTML contains an empty URL");
			}
			try {
				new URL(url);
			} catch {
				throw new Error("bookmark HTML contains an invalid URL");
			}
			nodes.push({
				nodeType: LocalNodeType.Bookmark,
				title: textContent(anchor),
				url,
				children: [],
			});
		}
		// A bare HR following an unclosed DT belongs after its entry. Never count a nested folder's HR here.
		const separators =
			tagName === "hr"
				? [child]
				: Array.from(child.children).filter((c) => c.localName === "hr");
		if (heading || anchor || separators.length) remaining.delete(child);
		for (const separator of separators) {
			remaining.delete(separator);
			nodes.push({
				nodeType: LocalNodeType.Separator,
				title: "",
				url: null,
				children: [],
			});
		}
	}
	return nodes;
}

function textContent(element: Element): string {
	return (element.textContent ?? "").trim();
}

function escapeHtmlText(value: string): string {
	return value
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;");
}

function escapeHtmlAttribute(value: string): string {
	return escapeHtmlText(value).replaceAll('"', "&quot;");
}
