export type BookmarkNodeType = "folder" | "bookmark" | "separator";

export interface BookmarkLibraryViewModel {
	id: string;
	kind: string;
	name: string;
	currentRevisionClock: number;
	createdAt?: string;
	updatedAt?: string;
}

export interface BookmarkNodeViewModel {
	id: string;
	libraryId: string;
	parentId: string | null;
	nodeType: BookmarkNodeType;
	title: string;
	sortKey: string;
	url?: string | null;
	urlNormalized?: string | null;
	isDeleted: boolean;
	createdAt?: string;
	updatedAt?: string;
}

export interface BookmarkTreeViewModel {
	library: BookmarkLibraryViewModel;
	nodes: BookmarkNodeViewModel[];
}

export interface BookmarkTreeItem {
	node: BookmarkNodeViewModel;
	children: BookmarkTreeItem[];
}

export interface BookmarkCreateNodeInput {
	parentId: string;
	nodeType: BookmarkNodeType;
	title: string;
	url?: string;
	sortKey?: string;
}

export interface BookmarkUpdateNodeInput {
	title?: string;
	url?: string;
	sortKey?: string;
}

export interface BookmarkMoveNodeInput {
	parentId: string;
	sortKey?: string;
}

export type BookmarkManagerState = "loading" | "empty" | "error" | "ready";
export type BookmarkManagerLayout = "desktop" | "mobile" | "extension-panel";
export type BookmarkTransferMode =
	| "merge_import"
	| "overwrite_import"
	| "merge_export"
	| "overwrite_export";

export interface HtmlImportSummaryViewModel {
	foldersCreated: number;
	bookmarksCreated: number;
	nodesUpdated: number;
	nodesDeleted: number;
	nodesSkipped: number;
	duplicatesMerged: number;
	excludedSubtrees: number;
	warnings: string[];
}

export interface HtmlExportSummaryViewModel {
	foldersExported: number;
	bookmarksExported: number;
	separatorsExported: number;
	excludedSubtrees: number;
}

export interface HtmlImportPreviewInput {
	targetParentId: string;
	mode: Extract<BookmarkTransferMode, "merge_import" | "overwrite_import">;
	html: string;
	filename?: string;
	excludeNodeIds: string[];
	excludePaths: string[];
	excludeTitles: string[];
}

export interface HtmlImportPreviewViewModel {
	previewId: string;
	libraryId: string;
	targetParentId: string;
	mode: Extract<BookmarkTransferMode, "merge_import" | "overwrite_import">;
	expiresAt: string;
	summary: HtmlImportSummaryViewModel;
}

export interface HtmlImportApplyViewModel {
	library: BookmarkLibraryViewModel;
	nodes: BookmarkNodeViewModel[];
	summary: HtmlImportSummaryViewModel;
}

export interface HtmlExportInput {
	rootNodeId: string;
	mode: Extract<BookmarkTransferMode, "merge_export" | "overwrite_export">;
	excludeNodeIds: string[];
	excludePaths: string[];
	excludeTitles: string[];
}

export interface HtmlExportViewModel {
	filename: string;
	contentType: string;
	html: string;
	summary: HtmlExportSummaryViewModel;
}

export interface BookmarkManagerProps {
	state: BookmarkManagerState;
	layout?: BookmarkManagerLayout;
	tree?: BookmarkTreeViewModel | null;
	selectedNodeId?: string | null;
	errorMessage?: string;
	className?: string;
	readOnly?: boolean;
	onRefresh?: () => void;
	onSelectNode?: (nodeId: string) => void;
	onCreateNode?: (input: BookmarkCreateNodeInput) => void;
	onUpdateNode?: (nodeId: string, input: BookmarkUpdateNodeInput) => void;
	onMoveNode?: (nodeId: string, input: BookmarkMoveNodeInput) => void;
	onDeleteNode?: (nodeId: string, recursive: boolean) => void;
	onRestoreNode?: (nodeId: string) => void;
	onPreviewHtmlImport?: (
		input: HtmlImportPreviewInput,
	) => Promise<HtmlImportPreviewViewModel> | HtmlImportPreviewViewModel;
	onApplyHtmlImport?: (
		previewId: string,
	) => Promise<HtmlImportApplyViewModel> | HtmlImportApplyViewModel;
	onExportHtml?: (
		input: HtmlExportInput,
	) => Promise<HtmlExportViewModel> | HtmlExportViewModel;
}
