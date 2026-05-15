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
}
