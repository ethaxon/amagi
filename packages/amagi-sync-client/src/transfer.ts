import { SyncClientError } from "./errors";
import {
	BookmarkTransferMode,
	type BookmarkTransferMode as BookmarkTransferModeType,
	type BookmarkTransferNode,
	type BookmarkTransferSelector,
	type BookmarkTransferSummary,
	BrowserBookmarkRootKind,
	type BrowserBookmarkRootKind as BrowserBookmarkRootKindType,
	LocalNodeType,
} from "./types";

export const EMPTY_TRANSFER_SUMMARY: BookmarkTransferSummary = {
	foldersCreated: 0,
	bookmarksCreated: 0,
	nodesUpdated: 0,
	nodesDeleted: 0,
	nodesSkipped: 0,
	duplicatesMerged: 0,
	excludedSubtrees: 0,
	warnings: [],
};

export function createEmptyTransferSummary(): BookmarkTransferSummary {
	return {
		...EMPTY_TRANSFER_SUMMARY,
		warnings: [],
	};
}

export function isBookmarkTransferMode(
	value: unknown,
): value is BookmarkTransferModeType {
	return Object.values(BookmarkTransferMode).includes(
		value as BookmarkTransferModeType,
	);
}

export function assertBookmarkTransferMode(
	value: unknown,
): BookmarkTransferModeType {
	if (isBookmarkTransferMode(value)) {
		return value;
	}
	throw new SyncClientError("bookmark transfer mode is invalid");
}

export function assertBrowserBookmarkRootKind(
	value: unknown,
): BrowserBookmarkRootKindType {
	if (
		Object.values(BrowserBookmarkRootKind).includes(
			value as BrowserBookmarkRootKindType,
		)
	) {
		return value as BrowserBookmarkRootKindType;
	}
	throw new SyncClientError("browser bookmark root kind is invalid");
}

export function validateTransferSelector(options: {
	selector: BookmarkTransferSelector;
	direction: "browser_to_amagi" | "amagi_to_browser";
	targetCanWriteChildren?: boolean;
}): void {
	const { selector } = options;
	if (!selector.libraryId?.trim()) {
		throw new SyncClientError("bookmark transfer requires a libraryId");
	}
	if (options.direction === "browser_to_amagi") {
		if (!selector.browserFolderId?.trim()) {
			throw new SyncClientError("browser source selector is required");
		}
		if (!selector.targetParentId?.trim()) {
			throw new SyncClientError("amagi target folder selector is required");
		}
		return;
	}
	if (!selector.rootNodeId?.trim()) {
		throw new SyncClientError("amagi source selector is required");
	}
	if (!selector.browserFolderId?.trim()) {
		throw new SyncClientError("browser target folder selector is required");
	}
	if (options.targetCanWriteChildren === false) {
		throw new SyncClientError("selected browser target cannot accept children");
	}
}

export function normalizeTransferTitle(value: string): string {
	return value.trim().toLocaleLowerCase();
}

export function normalizeTransferUrl(value: string | null | undefined): string {
	return (value ?? "").trim().toLocaleLowerCase();
}

export function normalizeTransferPath(value: string): string {
	return value.split("/").map(normalizeTransferTitle).filter(Boolean).join("/");
}

export function normalizeTransferExclusionLines(value: string): string[] {
	return value
		.split(/\r?\n|,/u)
		.map((entry) => entry.trim())
		.filter(Boolean);
}

export function filterTransferTree(options: {
	nodes: BookmarkTransferNode[];
	excludePaths?: string[];
	excludeTitles?: string[];
	summary?: BookmarkTransferSummary;
}): BookmarkTransferNode[] {
	const excludePaths = new Set(
		(options.excludePaths ?? []).map(normalizeTransferPath),
	);
	const excludeTitles = new Set(
		(options.excludeTitles ?? []).map(normalizeTransferTitle),
	);
	const summary = options.summary;

	const visit = (
		nodes: BookmarkTransferNode[],
		parentPath: string,
	): BookmarkTransferNode[] =>
		nodes.flatMap((node) => {
			const path = parentPath ? `${parentPath}/${node.title}` : node.title;
			if (
				excludeTitles.has(normalizeTransferTitle(node.title)) ||
				excludePaths.has(normalizeTransferPath(path))
			) {
				if (summary) {
					if (node.nodeType === LocalNodeType.Folder) {
						summary.excludedSubtrees += 1;
					} else {
						summary.nodesSkipped += 1;
					}
				}
				return [];
			}
			return [
				{
					...node,
					children: visit(node.children, path),
				},
			];
		});

	return visit(options.nodes, "");
}

export function dedupeTransferSiblings(
	nodes: BookmarkTransferNode[],
	summary: BookmarkTransferSummary = createEmptyTransferSummary(),
): BookmarkTransferNode[] {
	const seenBookmarkUrls = new Set<string>();
	const folderByTitle = new Map<string, BookmarkTransferNode>();
	const deduped: BookmarkTransferNode[] = [];
	for (const node of nodes) {
		if (node.nodeType === LocalNodeType.Bookmark) {
			const key = normalizeTransferUrl(node.url);
			if (key && seenBookmarkUrls.has(key)) {
				summary.duplicatesMerged += 1;
				continue;
			}
			key && seenBookmarkUrls.add(key);
		}
		if (node.nodeType === LocalNodeType.Folder) {
			const key = normalizeTransferTitle(node.title);
			const mergedNode = {
				...node,
				children: dedupeTransferSiblings(node.children, summary),
			};
			const existing = key ? folderByTitle.get(key) : undefined;
			if (existing) {
				existing.children = dedupeTransferSiblings(
					[...existing.children, ...mergedNode.children],
					summary,
				);
				summary.duplicatesMerged += 1;
				continue;
			}
			key && folderByTitle.set(key, mergedNode);
			deduped.push(mergedNode);
			continue;
		}
		deduped.push({
			...node,
			children: dedupeTransferSiblings(node.children, summary),
		});
	}
	return deduped;
}

export function countTransferNodes(nodes: BookmarkTransferNode[]): number {
	let count = 0;
	for (const node of nodes) {
		count += 1 + countTransferNodes(node.children);
	}
	return count;
}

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

export function parseNetscapeBookmarks(html: string): BookmarkTransferNode[] {
	const Parser = globalThis.DOMParser;
	if (!Parser) {
		throw new SyncClientError("DOMParser is required to parse bookmark HTML");
	}
	const document = new Parser().parseFromString(html, "text/html");
	const root =
		Array.from(document.querySelectorAll("dl")).find(
			(dl) => !dl.parentElement?.closest("dl"),
		) ?? null;
	if (!root) {
		throw new SyncClientError("bookmark HTML does not contain a DL root");
	}
	const nodes = parseDl(root);
	if (nodes.length === 0) {
		throw new SyncClientError("bookmark HTML does not contain bookmarks");
	}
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
		const hr = directOrDescendent(child, "hr");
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
