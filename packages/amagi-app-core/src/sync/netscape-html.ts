import { SyncClientError } from "./errors";
import type { BookmarkTransferNode } from "./peer-tree";
import { LocalNodeType } from "./protocol";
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
	const Parser = globalThis.DOMParser;
	if (!Parser) {
		throw new SyncClientError("DOMParser is required to parse bookmark HTML");
	}
	const document = new Parser().parseFromString(html, "text/html");
	const roots = Array.from(document.querySelectorAll("dl")).filter(
		(dl) => !dl.parentElement?.closest("dl"),
	);
	if (roots.length !== 1)
		throw new SyncClientError("bookmark HTML must contain exactly one DL root");
	return parseDl(roots[0]);
}

function serializeNodes(
	nodes: BookmarkTransferNode[],
	depth: number,
	lines: string[],
): void {
	const indent = "    ".repeat(depth);
	for (const node of nodes) {
		if (node.nodeType === LocalNodeType.Folder) {
			lines.push(`${indent}<DT><H3>${escapeHtmlText(node.title)}</H3></DT>`);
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

function parseDl(dl: Element): BookmarkTransferNode[] {
	const nodes: BookmarkTransferNode[] = [];
	const children = Array.from(dl.children);
	for (let index = 0; index < children.length; index += 1) {
		const child = children[index];
		const tagName = child.tagName.toLowerCase();
		if (tagName !== "dt") {
			continue;
		}
		// An unclosed DT holds its folder's whole DL, so a separator further down
		// must not be taken for this entry.
		const hr = directChild(child, "hr");
		if (hr) {
			nodes.push({
				nodeType: LocalNodeType.Separator,
				title: "",
				url: null,
				children: [],
			});
			continue;
		}
		const heading = directOrDescendent(child, "h3");
		if (heading) {
			const nested =
				directChild(child, "dl") ??
				(children[index + 1]?.tagName.toLowerCase() === "dl"
					? children[index + 1]
					: null);
			if (nested === children[index + 1]) {
				index += 1;
			}
			nodes.push({
				nodeType: LocalNodeType.Folder,
				title: textContent(heading),
				url: null,
				children: nested ? parseDl(nested) : [],
			});
			continue;
		}
		const anchor = directOrDescendent(child, "a");
		if (anchor) {
			const url = anchor.getAttribute("href")?.trim() ?? "";
			if (!url) {
				throw new SyncClientError("bookmark HTML contains an empty URL");
			}
			try {
				new URL(url);
			} catch {
				throw new SyncClientError(
					`bookmark HTML contains an invalid URL: ${url}`,
				);
			}
			nodes.push({
				nodeType: LocalNodeType.Bookmark,
				title: textContent(anchor),
				url,
				children: [],
			});
		}
	}
	return nodes;
}

function directChild(element: Element, tagName: string): Element | null {
	return (
		Array.from(element.children).find(
			(child) => child.tagName.toLowerCase() === tagName,
		) ?? null
	);
}

function directOrDescendent(element: Element, tagName: string): Element | null {
	return directChild(element, tagName) ?? element.querySelector(tagName);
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
