import {
	Alert,
	AmagiAppShell,
	Badge,
	type BookmarkCreateNodeInput,
	BookmarkManager,
	type BookmarkMoveNodeInput,
	type BookmarkTreeViewModel,
	type BookmarkUpdateNodeInput,
	Button,
	Card,
	StateBlock,
} from "@ethaxon/amagi-bookmark-ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { browser } from "wxt/browser";

import { ExtensionMessageType } from "../extension/messaging";
import {
	clearExtensionAuth,
	manualSyncResultToViewState,
	requestManualSync,
	resolveExtensionAuthorizationHeader,
	startExtensionLogin,
} from "../extension/runtime";
import {
	defaultExtensionConfig,
	defaultExtensionViewState,
	type ExtensionAuthState,
	ExtensionAuthStateStatus,
	type ExtensionViewState,
	ExtensionViewStateStatus,
} from "../extension/state";
import { requestDashboard } from "./options";
import {
	extensionAuthQueryOptions,
	extensionBookmarkTreeQueryOptions,
	extensionConfigQueryOptions,
	extensionQueryKeys,
	extensionStatusQueryOptions,
} from "./query-options";
import { type ExtensionRouteId, extensionShellRoutes } from "./routes";
import { extensionRuntimeEvents$ } from "./runtime-streams";

const defaultAuthState: ExtensionAuthState = {
	status: ExtensionAuthStateStatus.Unauthenticated,
	message: "Checking local extension auth state...",
	displayName: null,
	subject: null,
	usesDevBearerFallback: false,
};

export function PopupApp({
	activeRouteId,
	onNavigate,
}: {
	activeRouteId: ExtensionRouteId;
	onNavigate: (routeId: ExtensionRouteId) => void;
}) {
	const queryClient = useQueryClient();
	const statusQuery = useQuery(extensionStatusQueryOptions(browser));
	const authQuery = useQuery(extensionAuthQueryOptions(browser));
	const configQuery = useQuery(extensionConfigQueryOptions(browser));
	const config = configQuery.data ?? defaultExtensionConfig;
	const bookmarkQuery = useQuery({
		...extensionBookmarkTreeQueryOptions(browser, config),
		enabled: configQuery.isSuccess,
	});
	const [selectedBookmarkNodeId, setSelectedBookmarkNodeId] = useState<
		string | null
	>(null);
	const state = statusQuery.data ?? defaultExtensionViewState;
	const authState = authQuery.data ?? defaultAuthState;
	const bookmarkTree = bookmarkQuery.data?.tree ?? null;
	const bookmarkState = resolveBookmarkState(bookmarkQuery);
	const bookmarkMessage = resolveBookmarkMessage(bookmarkQuery);
	const canRunManualSync =
		authState.status === ExtensionAuthStateStatus.Authenticated ||
		authState.usesDevBearerFallback;
	const manualSyncMutation = useMutation({
		mutationFn: (type: ManualSyncMessageType) =>
			requestManualSync(browser, { type }),
		onMutate: (type) => {
			extensionRuntimeEvents$.next({
				type: "manual-sync:started",
				messageType: type,
			});
		},
		onSuccess: (response) => {
			const nextState = manualSyncResultToViewState(response);
			queryClient.setQueryData(extensionQueryKeys.status(), nextState);
			extensionRuntimeEvents$.next({
				type: "manual-sync:completed",
				state: nextState,
			});
			void queryClient.invalidateQueries({
				queryKey: extensionQueryKeys.auth(),
			});
		},
		onError: (error: unknown) => {
			const message = error instanceof Error ? error.message : String(error);
			const nextState: ExtensionViewState = {
				status: ExtensionViewStateStatus.Error,
				message,
				previewSummary: null,
			};
			queryClient.setQueryData(extensionQueryKeys.status(), nextState);
			extensionRuntimeEvents$.next({
				type: "manual-sync:failed",
				error: message,
			});
		},
	});
	const loginMutation = useMutation({
		mutationFn: () => startExtensionLogin(browser),
		onSuccess: () => {
			queryClient.setQueryData(extensionQueryKeys.status(), {
				...state,
				message: "Opened the extension login flow in a new tab.",
			});
		},
		onError: (error: unknown) => {
			queryClient.setQueryData(extensionQueryKeys.status(), {
				status: ExtensionViewStateStatus.Error,
				message: error instanceof Error ? error.message : String(error),
				previewSummary: null,
			});
		},
	});
	const clearAuthMutation = useMutation({
		mutationFn: () => clearExtensionAuth(browser),
		onSuccess: async () => {
			await queryClient.invalidateQueries({
				queryKey: extensionQueryKeys.auth(),
			});
			await queryClient.invalidateQueries({
				queryKey: extensionQueryKeys.bookmarkTreeRoot(),
			});
			queryClient.setQueryData(extensionQueryKeys.status(), {
				...state,
				message: "Cleared local extension auth state.",
			});
		},
		onError: (error: unknown) => {
			queryClient.setQueryData(extensionQueryKeys.status(), {
				status: ExtensionViewStateStatus.Error,
				message: error instanceof Error ? error.message : String(error),
				previewSummary: null,
			});
		},
	});
	const bookmarkMutation = useMutation({
		mutationFn: (input: BookmarkDashboardMutation) =>
			requestBookmarkMutation<BookmarkTreeViewModel["nodes"][number]>(
				input.path,
				input.init,
			),
		onSuccess: async () => {
			await queryClient.invalidateQueries({
				queryKey: extensionQueryKeys.bookmarkTreeRoot(),
			});
		},
	});
	const isPending =
		manualSyncMutation.isPending ||
		loginMutation.isPending ||
		clearAuthMutation.isPending ||
		bookmarkMutation.isPending;

	useEffect(() => {
		if (!bookmarkTree) {
			setSelectedBookmarkNodeId(null);
			return;
		}
		if (
			!selectedBookmarkNodeId ||
			!bookmarkTree.nodes.some((node) => node.id === selectedBookmarkNodeId)
		) {
			setSelectedBookmarkNodeId(bookmarkTree.nodes[0]?.id ?? null);
		}
	}, [bookmarkTree, selectedBookmarkNodeId]);

	return (
		<AmagiAppShell
			activeRouteId={activeRouteId}
			onNavigate={(routeId) => onNavigate(routeId as ExtensionRouteId)}
			routes={extensionShellRoutes}
			subtitle={
				<span>
					Auth: {authState.status} · Status: {state.status}
				</span>
			}
			title="Amagi"
			toolbar={
				<Badge variant={canRunManualSync ? "default" : "secondary"}>
					{canRunManualSync ? "sync ready" : "login needed"}
				</Badge>
			}
			variant="compact"
		>
			<PopupRouteContent
				activeRouteId={activeRouteId}
				authState={authState}
				bookmarkMessage={bookmarkMessage}
				bookmarkState={bookmarkState}
				bookmarkTree={bookmarkTree}
				canRunManualSync={canRunManualSync}
				isPending={isPending}
				onApply={() => void handleSyncAction(ExtensionMessageType.Apply)}
				onClearAuth={() => void handleClearAuth()}
				onCreateNode={(input) => void createBookmarkNode(input)}
				onDeleteNode={(nodeId, recursive) =>
					void deleteBookmarkNode(nodeId, recursive)
				}
				onLogin={() => void handleLogin()}
				onMoveNode={(nodeId, input) => void moveBookmarkNode(nodeId, input)}
				onOpenOptions={() => void browser.runtime.openOptionsPage()}
				onPreview={() => void handleSyncAction(ExtensionMessageType.Preview)}
				onRefreshBookmarks={() =>
					void queryClient.invalidateQueries({
						queryKey: extensionQueryKeys.bookmarkTreeRoot(),
					})
				}
				onRestoreNode={(nodeId) => void restoreBookmarkNode(nodeId)}
				onSelectBookmarkNode={setSelectedBookmarkNodeId}
				onUpdateNode={(nodeId, input) => void updateBookmarkNode(nodeId, input)}
				selectedBookmarkNodeId={selectedBookmarkNodeId}
				state={state}
			/>
		</AmagiAppShell>
	);

	async function handleSyncAction(
		type:
			| typeof ExtensionMessageType.Preview
			| typeof ExtensionMessageType.Apply,
	) {
		await manualSyncMutation.mutateAsync(type);
	}

	async function handleLogin() {
		await loginMutation.mutateAsync();
	}

	async function handleClearAuth() {
		await clearAuthMutation.mutateAsync();
	}

	async function createBookmarkNode(input: BookmarkCreateNodeInput) {
		if (!bookmarkTree) {
			return;
		}
		const node = await bookmarkMutation.mutateAsync(
			createPopupCreateBookmarkMutation(bookmarkTree.library.id, input),
		);
		setSelectedBookmarkNodeId(node.id);
	}

	async function updateBookmarkNode(
		nodeId: string,
		input: BookmarkUpdateNodeInput,
	) {
		const node = await bookmarkMutation.mutateAsync(
			createPopupUpdateBookmarkMutation(nodeId, input),
		);
		setSelectedBookmarkNodeId(node.id);
	}

	async function moveBookmarkNode(
		nodeId: string,
		input: BookmarkMoveNodeInput,
	) {
		const node = await bookmarkMutation.mutateAsync(
			createPopupMoveBookmarkMutation(nodeId, input),
		);
		setSelectedBookmarkNodeId(node.id);
	}

	async function deleteBookmarkNode(nodeId: string, recursive: boolean) {
		const node = await bookmarkMutation.mutateAsync(
			createPopupDeleteBookmarkMutation(nodeId, recursive),
		);
		setSelectedBookmarkNodeId(node.id);
	}

	async function restoreBookmarkNode(nodeId: string) {
		const node = await bookmarkMutation.mutateAsync(
			createPopupRestoreBookmarkMutation(nodeId),
		);
		setSelectedBookmarkNodeId(node.id);
	}

	async function requestBookmarkMutation<T>(path: string, init: RequestInit) {
		const authorizationHeader = await resolveExtensionAuthorizationHeader(
			browser,
			config,
		);
		if (!authorizationHeader) {
			throw new Error("Log in before editing cloud bookmarks.");
		}
		return requestDashboard<T>(config, authorizationHeader, path, fetch, init);
	}
}

type ManualSyncMessageType =
	| typeof ExtensionMessageType.Preview
	| typeof ExtensionMessageType.Apply;

export interface BookmarkDashboardMutation {
	init: RequestInit;
	path: string;
}

export function createPopupCreateBookmarkMutation(
	libraryId: string,
	input: BookmarkCreateNodeInput,
): BookmarkDashboardMutation {
	return {
		path: `/api/v1/dashboard/libraries/${libraryId}/nodes`,
		init: {
			method: "POST",
			body: JSON.stringify(input),
		},
	};
}

export function createPopupUpdateBookmarkMutation(
	nodeId: string,
	input: BookmarkUpdateNodeInput,
): BookmarkDashboardMutation {
	return {
		path: `/api/v1/dashboard/nodes/${nodeId}`,
		init: {
			method: "PATCH",
			body: JSON.stringify(input),
		},
	};
}

export function createPopupMoveBookmarkMutation(
	nodeId: string,
	input: BookmarkMoveNodeInput,
): BookmarkDashboardMutation {
	return {
		path: `/api/v1/dashboard/nodes/${nodeId}/move`,
		init: {
			method: "POST",
			body: JSON.stringify(input),
		},
	};
}

export function createPopupDeleteBookmarkMutation(
	nodeId: string,
	recursive: boolean,
): BookmarkDashboardMutation {
	return {
		path: `/api/v1/dashboard/nodes/${nodeId}/delete`,
		init: {
			method: "POST",
			body: JSON.stringify({ recursive }),
		},
	};
}

export function createPopupRestoreBookmarkMutation(
	nodeId: string,
): BookmarkDashboardMutation {
	return {
		path: `/api/v1/dashboard/nodes/${nodeId}/restore`,
		init: {
			method: "POST",
			body: JSON.stringify({}),
		},
	};
}

function resolveBookmarkState(query: {
	data?: { tree: BookmarkTreeViewModel | null };
	error: Error | null;
	isError: boolean;
	isLoading: boolean;
}): "empty" | "error" | "loading" | "ready" {
	if (query.isLoading) {
		return "loading";
	}
	if (query.isError) {
		return "error";
	}
	return query.data?.tree ? "ready" : "empty";
}

function resolveBookmarkMessage(query: {
	data?: { message: string };
	error: Error | null;
	isError: boolean;
	isLoading: boolean;
}) {
	if (query.isLoading) {
		return "Loading amagi bookmarks...";
	}
	if (query.isError) {
		return query.error?.message ?? "Unable to load amagi bookmarks.";
	}
	return query.data?.message ?? "Log in before editing cloud bookmarks.";
}

function PopupRouteContent({
	activeRouteId,
	authState,
	bookmarkMessage,
	bookmarkState,
	bookmarkTree,
	canRunManualSync,
	isPending,
	onApply,
	onClearAuth,
	onCreateNode,
	onDeleteNode,
	onLogin,
	onMoveNode,
	onOpenOptions,
	onPreview,
	onRefreshBookmarks,
	onRestoreNode,
	onSelectBookmarkNode,
	onUpdateNode,
	selectedBookmarkNodeId,
	state,
}: {
	activeRouteId: ExtensionRouteId;
	authState: ExtensionAuthState;
	bookmarkMessage: string;
	bookmarkState: "loading" | "empty" | "error" | "ready";
	bookmarkTree: BookmarkTreeViewModel | null;
	canRunManualSync: boolean;
	isPending: boolean;
	onApply: () => void;
	onClearAuth: () => void;
	onCreateNode: (input: BookmarkCreateNodeInput) => void;
	onDeleteNode: (nodeId: string, recursive: boolean) => void;
	onLogin: () => void;
	onMoveNode: (nodeId: string, input: BookmarkMoveNodeInput) => void;
	onOpenOptions: () => void;
	onPreview: () => void;
	onRefreshBookmarks: () => void;
	onRestoreNode: (nodeId: string) => void;
	onSelectBookmarkNode: (nodeId: string) => void;
	onUpdateNode: (nodeId: string, input: BookmarkUpdateNodeInput) => void;
	selectedBookmarkNodeId: string | null;
	state: ExtensionViewState;
}) {
	if (activeRouteId === "settings") {
		return (
			<section className="amagi-route-stack">
				<Card title={`Auth: ${authState.status}`}>
					<p>{authState.message}</p>
					{authState.displayName ? (
						<strong>{authState.displayName}</strong>
					) : null}
					{authState.subject ? <code>{authState.subject}</code> : null}
					<div className="amagi-grid-2">
						<Button disabled={isPending} onClick={onLogin} type="button">
							Login with Dex
						</Button>
						<Button
							disabled={isPending}
							onClick={onClearAuth}
							type="button"
							variant="ghost"
						>
							Clear Auth
						</Button>
					</div>
				</Card>
				<Button onClick={onOpenOptions} type="button" variant="secondary">
					Open advanced options
				</Button>
			</section>
		);
	}

	if (activeRouteId === "sync") {
		return (
			<section className="amagi-route-stack">
				<Card title="Manual Sync">
					<p>{state.message}</p>
					<div className="amagi-grid-2">
						<Button
							disabled={isPending || !canRunManualSync}
							onClick={onPreview}
							type="button"
						>
							Preview
						</Button>
						<Button
							disabled={isPending || !canRunManualSync}
							onClick={onApply}
							type="button"
							variant="default"
						>
							Apply
						</Button>
					</div>
				</Card>
				<Card title="Preview Summary">
					{state.previewSummary ? (
						<div className="amagi-metric-grid">
							<div className="amagi-metric">
								<strong>{state.previewSummary.serverToLocal}</strong>
								<span>server to local</span>
							</div>
							<div className="amagi-metric">
								<strong>{state.previewSummary.localToServerAccepted}</strong>
								<span>local accepted</span>
							</div>
							<div className="amagi-metric">
								<strong>{state.previewSummary.conflicts}</strong>
								<span>conflicts</span>
							</div>
						</div>
					) : (
						<StateBlock title="No pending preview cached">
							Run Preview before applying manual sync.
						</StateBlock>
					)}
				</Card>
			</section>
		);
	}

	if (activeRouteId === "native-transfer") {
		return (
			<StateBlock
				action={
					<Button onClick={onOpenOptions} type="button">
						Open transfer workspace
					</Button>
				}
				title="Native browser transfer"
			>
				Popup keeps the entry point visible; the wide options workspace handles
				large preview and apply forms.
			</StateBlock>
		);
	}

	if (activeRouteId === "transfers") {
		return (
			<StateBlock
				action={
					<Button onClick={onOpenOptions} type="button">
						Open import/export workspace
					</Button>
				}
				title="HTML import and export"
			>
				Open options to run file-backed HTML transfer flows with the selected
				amagi library.
			</StateBlock>
		);
	}

	if (activeRouteId === "search") {
		return (
			<StateBlock title="Search">
				Search will use the shared bookmark tree once the popup data loader is
				promoted from options into the compact shell.
			</StateBlock>
		);
	}

	return (
		<section className="amagi-route-stack">
			<Alert variant="default">
				Auth: {authState.status}. {authState.message}
			</Alert>
			<Alert
				variant={
					state.status === ExtensionViewStateStatus.Error
						? "destructive"
						: "default"
				}
			>
				{state.message}
			</Alert>
			<BookmarkManager
				errorMessage={bookmarkMessage}
				layout="extension-panel"
				selectedNodeId={selectedBookmarkNodeId}
				state={bookmarkState}
				tree={bookmarkTree}
				onCreateNode={onCreateNode}
				onDeleteNode={onDeleteNode}
				onMoveNode={onMoveNode}
				onRefresh={onRefreshBookmarks}
				onRestoreNode={onRestoreNode}
				onSelectNode={onSelectBookmarkNode}
				onUpdateNode={onUpdateNode}
			/>
			<Button onClick={onOpenOptions} type="button" variant="secondary">
				Open wide workspace
			</Button>
		</section>
	);
}
