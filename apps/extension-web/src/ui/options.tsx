import {
	AmagiAppShell,
	Badge,
	type BookmarkCreateNodeInput,
	BookmarkManager,
	type BookmarkMoveNodeInput,
	type BookmarkNodeType,
	type BookmarkTreeViewModel,
	type BookmarkUpdateNodeInput,
	Button,
	Card,
	Field,
	type HtmlExportInput,
	type HtmlExportViewModel,
	type HtmlImportApplyViewModel,
	type HtmlImportPreviewInput,
	type HtmlImportPreviewViewModel,
	Input,
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
	StateBlock,
	Textarea,
} from "@ethaxon/amagi-bookmark-ui";
import {
	BookmarkTransferMode,
	type BookmarkTransferNode,
	type BookmarkTransferSelector,
	type BookmarkTransferSummary,
	type BrowserBookmarkTargetView,
	normalizeTransferExclusionLines,
	parseNetscapeBookmarks,
	serializeNetscapeBookmarks,
} from "@ethaxon/amagi-sync-client";
import {
	applyBrowserTransfer,
	loadBrowserBookmarkSubtree,
	previewBrowserTransfer,
} from "@ethaxon/amagi-webext";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { browser } from "wxt/browser";

import {
	clearExtensionAuth,
	resolveExtensionAuthorizationHeader,
	saveBrowserExtensionConfig,
	startExtensionLogin,
} from "../extension/runtime";
import {
	defaultExtensionConfig,
	type ExtensionAuthState,
	type ExtensionConfig,
} from "../extension/state";
import {
	type ExtensionBookmarkTreeQueryData,
	extensionAuthQueryOptions,
	extensionBookmarkTreeQueryOptions,
	extensionConfigQueryOptions,
	extensionNativeTargetsQueryOptions,
	extensionQueryKeys,
} from "./query-options";
import { type ExtensionRouteId, extensionShellRoutes } from "./routes";

const defaultAuthState: ExtensionAuthState = {
	status: "unauthenticated",
	message: "Checking local extension auth state...",
	displayName: null,
	subject: null,
	usesDevBearerFallback: false,
};

function SelectControl({
	disabled,
	onValueChange,
	options,
	placeholder = "Select an option",
	value,
}: {
	disabled?: boolean;
	onValueChange: (value: string) => void;
	options: readonly { value: string; label: string }[];
	placeholder?: string;
	value?: string;
}) {
	return (
		<Select
			disabled={disabled}
			value={value ?? ""}
			onValueChange={onValueChange}
		>
			<SelectTrigger>
				<SelectValue placeholder={placeholder} />
			</SelectTrigger>
			<SelectContent>
				{options.map((option) => (
					<SelectItem key={option.value} value={option.value}>
						{option.label}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

export function OptionsApp({
	activeRouteId,
	onNavigate,
}: {
	activeRouteId: ExtensionRouteId;
	onNavigate: (routeId: ExtensionRouteId) => void;
}) {
	const queryClient = useQueryClient();
	const configQuery = useQuery(extensionConfigQueryOptions(browser));
	const [config, setConfig] = useState<ExtensionConfig>(defaultExtensionConfig);
	const [status, setStatus] = useState("Loading options...");
	const [selectedBookmarkNodeId, setSelectedBookmarkNodeId] = useState<
		string | null
	>(null);
	const authQuery = useQuery(extensionAuthQueryOptions(browser));
	const bookmarkTreeQuery = useQuery({
		...extensionBookmarkTreeQueryOptions(browser, config),
		enabled: configQuery.isSuccess,
	});
	const nativeTargetsQuery = useQuery(
		extensionNativeTargetsQueryOptions(browser),
	);
	const authState = authQuery.data ?? defaultAuthState;
	const bookmarkMutation = useMutation({
		mutationFn: (input: BookmarkDashboardMutation) =>
			requestBookmarkMutation<DashboardBookmarkNodeView>(
				input.path,
				input.init,
			),
		onSuccess: async () => {
			await queryClient.invalidateQueries({
				queryKey: extensionQueryKeys.bookmarkTreeRoot(),
			});
		},
	});
	const saveOptionsMutation = useMutation({
		mutationFn: () => saveBrowserExtensionConfig(browser, config),
		onSuccess: async () => {
			queryClient.setQueryData(extensionQueryKeys.config(), config);
			await queryClient.invalidateQueries({
				queryKey: extensionQueryKeys.auth(),
			});
			await queryClient.invalidateQueries({
				queryKey: extensionQueryKeys.bookmarkTreeRoot(),
			});
			setStatus("Saved local extension config.");
		},
		onError: (error: unknown) => {
			setStatus(error instanceof Error ? error.message : String(error));
		},
	});
	const loginMutation = useMutation({
		mutationFn: () => startExtensionLogin(browser),
		onSuccess: () => setStatus("Opened the extension login flow in a new tab."),
		onError: (error: unknown) => {
			setStatus(error instanceof Error ? error.message : String(error));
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
			setSelectedBookmarkNodeId(null);
			setStatus("Cleared local extension auth state.");
		},
		onError: (error: unknown) => {
			setStatus(error instanceof Error ? error.message : String(error));
		},
	});
	const bookmarkTree = bookmarkTreeQuery.data?.tree ?? null;
	const bookmarkState = resolveBookmarkState(bookmarkTreeQuery);
	const bookmarkMessage = resolveBookmarkMessage(bookmarkTreeQuery);
	const browserTargets = nativeTargetsQuery.data?.targets ?? [];
	const browserTargetState = nativeTargetsQuery.isLoading
		? "loading"
		: nativeTargetsQuery.isError
			? "error"
			: "ready";
	const browserTargetMessage =
		nativeTargetsQuery.error instanceof Error
			? nativeTargetsQuery.error.message
			: nativeTargetsQuery.isLoading
				? "Loading native browser bookmark folders..."
				: (nativeTargetsQuery.data?.message ??
					"No native browser bookmark folders are available.");

	useEffect(() => {
		if (configQuery.data) {
			setConfig(configQuery.data);
			setStatus("Loaded local extension config.");
		}
		if (configQuery.error instanceof Error) {
			setStatus(configQuery.error.message);
		}
	}, [configQuery.data, configQuery.error]);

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
			subtitle="Extension wide workspace for settings, auth, bookmark CRUD, and transfer previews."
			title="Amagi Extension Options"
			toolbar={
				<>
					<Badge
						variant={
							authState.status === "authenticated" ? "default" : "secondary"
						}
					>
						{authState.status}
					</Badge>
					<Badge variant={bookmarkState === "ready" ? "secondary" : "outline"}>
						{bookmarkState}
					</Badge>
				</>
			}
			variant="wide"
		>
			{renderOptionsRoute()}
		</AmagiAppShell>
	);

	function renderOptionsRoute() {
		switch (activeRouteId) {
			case "libraries":
				return renderBookmarkWorkspace(false);
			case "transfers":
				return renderBookmarkWorkspace(true);
			case "native-transfer":
				return renderNativeTransferWorkspace();
			case "search":
				return (
					<StateBlock title="Search">
						Search will share the loaded bookmark tree after the options feature
						modules are split from the current route shell.
					</StateBlock>
				);
			case "sync":
				return (
					<StateBlock title="Manual sync">
						Manual preview/apply remains in the popup route while the wider sync
						workspace is promoted into this options route.
					</StateBlock>
				);
			default:
				return renderSettingsWorkspace();
		}
	}

	function renderBookmarkWorkspace(withTransfers: boolean) {
		return (
			<section className="amagi-route-stack">
				<BookmarkManager
					layout="extension-panel"
					state={bookmarkState}
					selectedNodeId={selectedBookmarkNodeId}
					tree={bookmarkTree}
					errorMessage={bookmarkMessage}
					onRefresh={() => void refreshBookmarks()}
					onSelectNode={setSelectedBookmarkNodeId}
					onCreateNode={(input) => void createBookmarkNode(input)}
					onUpdateNode={(nodeId, input) =>
						void updateBookmarkNode(nodeId, input)
					}
					onMoveNode={(nodeId, input) => void moveBookmarkNode(nodeId, input)}
					onDeleteNode={(nodeId, recursive) =>
						void deleteBookmarkNode(nodeId, recursive)
					}
					onRestoreNode={(nodeId) => void restoreBookmarkNode(nodeId)}
					onPreviewHtmlImport={
						withTransfers ? (input) => previewHtmlImport(input) : undefined
					}
					onApplyHtmlImport={
						withTransfers
							? (previewId) => applyHtmlImport(previewId)
							: undefined
					}
					onExportHtml={
						withTransfers ? (input) => exportHtml(input) : undefined
					}
				/>
			</section>
		);
	}

	function renderNativeTransferWorkspace() {
		return (
			<NativeBookmarkTransferPanel
				browserTargetMessage={browserTargetMessage}
				browserTargetState={browserTargetState}
				browserTargets={browserTargets}
				tree={bookmarkTree}
				onRefreshTargets={() => void refreshNativeBookmarkTargets()}
				onPreviewBrowserToAmagi={(input) => previewBrowserToAmagi(input)}
				onApplyBrowserToAmagi={(previewId) => applyHtmlImport(previewId)}
				onPreviewAmagiToBrowser={(input) => previewAmagiToBrowser(input)}
				onApplyAmagiToBrowser={(pending) => applyAmagiToBrowser(pending)}
			/>
		);
	}

	function renderSettingsWorkspace() {
		return (
			<section className="amagi-route-stack">
				<Card
					title="Extension settings"
					actions={
						<>
							<Button onClick={() => void handleLogin()} type="button">
								Login with Dex
							</Button>
							<Button onClick={() => void handleClearAuth()} type="button">
								Clear Auth
							</Button>
						</>
					}
				>
					<div className="grid gap-2">
						<strong>Auth Status: {authState.status}</strong>
						<span className="text-sm text-muted-foreground">
							{authState.message}
						</span>
						{authState.displayName ? (
							<span>{authState.displayName}</span>
						) : null}
						{authState.subject ? (
							<code className="text-xs">{authState.subject}</code>
						) : null}
					</div>
				</Card>
				<Card title="Connection">
					<form
						className="grid gap-4"
						onSubmit={(event) => {
							event.preventDefault();
							void saveOptions();
						}}
					>
						<Field label="API Base URL">
							<Input
								onChange={(event) =>
									setConfig((current) => ({
										...current,
										apiBaseUrl: event.currentTarget.value,
									}))
								}
								value={config.apiBaseUrl}
							/>
						</Field>
						<Field label="OIDC Source">
							<Input
								onChange={(event) =>
									setConfig((current) => ({
										...current,
										oidcSource: event.currentTarget.value,
									}))
								}
								value={config.oidcSource}
							/>
						</Field>
						<details className="advanced-fallback">
							<summary>Advanced Dev Fallback</summary>
							<div className="mt-3 grid gap-3">
								<p className="m-0 text-sm text-muted-foreground">
									Only use this token field when debugging frontend auth issues.
									The normal happy path should use Login with Dex.
								</p>
								<Field label="Dev Bearer Token Placeholder">
									<Input
										onChange={(event) =>
											setConfig((current) => ({
												...current,
												devBearerToken: event.currentTarget.value,
											}))
										}
										value={config.devBearerToken}
									/>
								</Field>
							</div>
						</details>
						<div className="flex flex-wrap items-center gap-3">
							<Button type="submit">Save Options</Button>
							<span className="text-sm text-muted-foreground">{status}</span>
						</div>
					</form>
				</Card>
			</section>
		);
	}

	async function saveOptions() {
		await saveOptionsMutation.mutateAsync();
	}

	async function handleLogin() {
		await loginMutation.mutateAsync();
	}

	async function handleClearAuth() {
		await clearAuthMutation.mutateAsync();
	}

	async function refreshBookmarks() {
		await queryClient.invalidateQueries({
			queryKey: extensionQueryKeys.bookmarkTreeRoot(),
		});
	}

	async function refreshNativeBookmarkTargets() {
		await queryClient.invalidateQueries({
			queryKey: extensionQueryKeys.nativeTargets(),
		});
	}

	async function createBookmarkNode(input: BookmarkCreateNodeInput) {
		if (!bookmarkTree) {
			return;
		}
		const node = await bookmarkMutation.mutateAsync({
			path: `/api/v1/dashboard/libraries/${bookmarkTree.library.id}/nodes`,
			init: {
				method: "POST",
				body: JSON.stringify(input),
			},
		});
		setStatus(`Created bookmark node ${node.title}.`);
	}

	async function updateBookmarkNode(
		nodeId: string,
		input: BookmarkUpdateNodeInput,
	) {
		const node = await bookmarkMutation.mutateAsync({
			path: `/api/v1/dashboard/nodes/${nodeId}`,
			init: {
				method: "PATCH",
				body: JSON.stringify(input),
			},
		});
		setStatus(`Updated bookmark node ${node.title}.`);
	}

	async function moveBookmarkNode(
		nodeId: string,
		input: BookmarkMoveNodeInput,
	) {
		const node = await bookmarkMutation.mutateAsync({
			path: `/api/v1/dashboard/nodes/${nodeId}/move`,
			init: {
				method: "POST",
				body: JSON.stringify(input),
			},
		});
		setStatus(`Moved bookmark node ${node.title}.`);
	}

	async function deleteBookmarkNode(nodeId: string, recursive: boolean) {
		const node = await bookmarkMutation.mutateAsync({
			path: `/api/v1/dashboard/nodes/${nodeId}/delete`,
			init: {
				method: "POST",
				body: JSON.stringify({ recursive }),
			},
		});
		setStatus(`Deleted bookmark node ${node.title}.`);
	}

	async function restoreBookmarkNode(nodeId: string) {
		const node = await bookmarkMutation.mutateAsync({
			path: `/api/v1/dashboard/nodes/${nodeId}/restore`,
			init: {
				method: "POST",
				body: JSON.stringify({}),
			},
		});
		setStatus(`Restored bookmark node ${node.title}.`);
	}

	async function requestBookmarkMutation<T>(path: string, init: RequestInit) {
		const authorizationHeader = await resolveExtensionAuthorizationHeader(
			browser,
			config,
		);
		if (!authorizationHeader || !bookmarkTree) {
			throw new Error("Load a dashboard library before editing bookmarks.");
		}
		return requestDashboard<T>(config, authorizationHeader, path, fetch, init);
	}

	async function previewHtmlImport(
		input: HtmlImportPreviewInput,
	): Promise<HtmlImportPreviewViewModel> {
		const authorizationHeader = await resolveExtensionAuthorizationHeader(
			browser,
			config,
		);
		if (!authorizationHeader || !bookmarkTree) {
			throw new Error("Load a dashboard library before importing HTML.");
		}
		return requestDashboard<HtmlImportPreviewViewModel>(
			config,
			authorizationHeader,
			`/api/v1/dashboard/libraries/${bookmarkTree.library.id}/imports/html/preview`,
			fetch,
			{
				method: "POST",
				body: JSON.stringify(input),
			},
		);
	}

	async function applyHtmlImport(
		previewId: string,
	): Promise<HtmlImportApplyViewModel> {
		const authorizationHeader = await resolveExtensionAuthorizationHeader(
			browser,
			config,
		);
		if (!authorizationHeader || !bookmarkTree) {
			throw new Error("Load a dashboard library before applying HTML import.");
		}
		const applied = await requestDashboard<HtmlImportApplyViewModel>(
			config,
			authorizationHeader,
			`/api/v1/dashboard/libraries/${bookmarkTree.library.id}/imports/html/apply`,
			fetch,
			{
				method: "POST",
				body: JSON.stringify({ previewId, confirm: true }),
			},
		);
		queryClient.setQueryData<ExtensionBookmarkTreeQueryData>(
			extensionQueryKeys.bookmarkTree(config),
			{
				message: `Loaded bookmark library ${applied.library.name}.`,
				tree: applied,
			},
		);
		setSelectedBookmarkNodeId(applied.nodes[0]?.id ?? null);
		return applied;
	}

	async function exportHtml(
		input: HtmlExportInput,
	): Promise<HtmlExportViewModel> {
		const authorizationHeader = await resolveExtensionAuthorizationHeader(
			browser,
			config,
		);
		if (!authorizationHeader || !bookmarkTree) {
			throw new Error("Load a dashboard library before exporting HTML.");
		}
		return requestDashboard<HtmlExportViewModel>(
			config,
			authorizationHeader,
			`/api/v1/dashboard/libraries/${bookmarkTree.library.id}/exports/html`,
			fetch,
			{
				method: "POST",
				body: JSON.stringify(input),
			},
		);
	}

	async function previewBrowserToAmagi(
		input: BrowserToAmagiPreviewInput,
	): Promise<HtmlImportPreviewViewModel> {
		const authorizationHeader = await resolveExtensionAuthorizationHeader(
			browser,
			config,
		);
		if (!authorizationHeader || !bookmarkTree) {
			throw new Error("Load a dashboard library before previewing transfer.");
		}
		const source = browserTargets.find(
			(target) => target.id === input.browserSourceId,
		);
		if (!source) {
			throw new Error("Select a browser source folder.");
		}
		const nodes = await loadBrowserBookmarkSubtree({
			browser,
			selector: {
				browserFolderId: source.id,
				browserFolderPath: source.path,
				excludePaths: input.excludePaths,
				excludeTitles: input.excludeTitles,
			},
		});
		return requestDashboard<HtmlImportPreviewViewModel>(
			config,
			authorizationHeader,
			`/api/v1/dashboard/libraries/${bookmarkTree.library.id}/imports/html/preview`,
			fetch,
			{
				method: "POST",
				body: JSON.stringify({
					targetParentId: input.targetParentId,
					mode: input.mode,
					html: serializeNetscapeBookmarks(nodes),
					filename: `${source.title || source.id}.html`,
					excludeNodeIds: [],
					excludePaths: input.excludePaths,
					excludeTitles: input.excludeTitles,
				} satisfies HtmlImportPreviewInput),
			},
		);
	}

	async function previewAmagiToBrowser(
		input: AmagiToBrowserPreviewInput,
	): Promise<PendingAmagiToBrowserTransfer> {
		if (!bookmarkTree) {
			throw new Error("Load a dashboard library before previewing transfer.");
		}
		const target = browserTargets.find(
			(candidate) => candidate.id === input.browserTargetId,
		);
		if (!target) {
			throw new Error("Select a browser target folder.");
		}
		const exported = await exportHtml({
			rootNodeId: input.rootNodeId,
			mode: input.mode,
			excludeNodeIds: [],
			excludePaths: input.excludePaths,
			excludeTitles: input.excludeTitles,
		});
		const nodes = parseNetscapeBookmarks(exported.html);
		const selector = nativeSelector({
			libraryId: bookmarkTree.library.id,
			rootNodeId: input.rootNodeId,
			target,
			excludePaths: input.excludePaths,
			excludeTitles: input.excludeTitles,
		});
		const summary = await previewBrowserTransfer({
			browser,
			mode: input.mode,
			target,
			selector,
			nodes,
		});
		return {
			mode: input.mode,
			target,
			selector,
			nodes,
			summary,
		};
	}

	async function applyAmagiToBrowser(
		pending: PendingAmagiToBrowserTransfer,
	): Promise<BookmarkTransferSummary> {
		return applyBrowserTransfer({
			browser,
			mode: pending.mode,
			target: pending.target,
			selector: pending.selector,
			nodes: pending.nodes,
			confirm: true,
		});
	}
}

interface BrowserToAmagiPreviewInput {
	browserSourceId: string;
	targetParentId: string;
	mode: Extract<BookmarkTransferMode, "merge_import" | "overwrite_import">;
	excludePaths: string[];
	excludeTitles: string[];
}

interface AmagiToBrowserPreviewInput {
	rootNodeId: string;
	browserTargetId: string;
	mode: Extract<BookmarkTransferMode, "merge_export" | "overwrite_export">;
	excludePaths: string[];
	excludeTitles: string[];
}

interface PendingAmagiToBrowserTransfer {
	mode: Extract<BookmarkTransferMode, "merge_export" | "overwrite_export">;
	target: BrowserBookmarkTargetView;
	selector: BookmarkTransferSelector;
	nodes: BookmarkTransferNode[];
	summary: BookmarkTransferSummary;
}

interface BookmarkDashboardMutation {
	init: RequestInit;
	path: string;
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

export function NativeBookmarkTransferPanel({
	browserTargetState,
	browserTargetMessage,
	browserTargets,
	tree,
	onRefreshTargets,
	onPreviewBrowserToAmagi,
	onApplyBrowserToAmagi,
	onPreviewAmagiToBrowser,
	onApplyAmagiToBrowser,
}: {
	browserTargetState: "loading" | "error" | "ready";
	browserTargetMessage: string;
	browserTargets: BrowserBookmarkTargetView[];
	tree: BookmarkTreeViewModel | null;
	onRefreshTargets?: () => void;
	onPreviewBrowserToAmagi?: (
		input: BrowserToAmagiPreviewInput,
	) => Promise<HtmlImportPreviewViewModel>;
	onApplyBrowserToAmagi?: (
		previewId: string,
	) => Promise<HtmlImportApplyViewModel>;
	onPreviewAmagiToBrowser?: (
		input: AmagiToBrowserPreviewInput,
	) => Promise<PendingAmagiToBrowserTransfer>;
	onApplyAmagiToBrowser?: (
		pending: PendingAmagiToBrowserTransfer,
	) => Promise<BookmarkTransferSummary>;
}) {
	const folders =
		tree?.nodes.filter(
			(node) => node.nodeType === "folder" && !node.isDeleted,
		) ?? [];
	const sourceNodes = tree?.nodes.filter((node) => !node.isDeleted) ?? [];
	const writableTargets = browserTargets.filter(
		(target) => target.canWriteChildren,
	);
	const readableTargets = browserTargets.filter(
		(target) => target.canReadChildren && target.rootKind !== "root",
	);
	const [browserSourceId, setBrowserSourceId] = useState(
		readableTargets[0]?.id ?? "",
	);
	const [amagiTargetId, setAmagiTargetId] = useState(folders[0]?.id ?? "");
	const [browserToAmagiMode, setBrowserToAmagiMode] = useState<
		"merge_import" | "overwrite_import"
	>(BookmarkTransferMode.MergeImport);
	const [amagiRootId, setAmagiRootId] = useState(sourceNodes[0]?.id ?? "");
	const [browserTargetId, setBrowserTargetId] = useState(
		writableTargets[0]?.id ?? "",
	);
	const [amagiToBrowserMode, setAmagiToBrowserMode] = useState<
		"merge_export" | "overwrite_export"
	>(BookmarkTransferMode.MergeExport);
	const [excludePaths, setExcludePaths] = useState("");
	const [excludeTitles, setExcludeTitles] = useState("");
	const [browserToAmagiPreview, setBrowserToAmagiPreview] =
		useState<HtmlImportPreviewViewModel | null>(null);
	const [amagiToBrowserPreview, setAmagiToBrowserPreview] =
		useState<PendingAmagiToBrowserTransfer | null>(null);
	const [activeTransfer, setActiveTransfer] = useState<
		"browser-preview" | "browser-apply" | "amagi-preview" | "amagi-apply" | null
	>(null);
	const [message, setMessage] = useState("");
	const [error, setError] = useState("");
	const isBusy = activeTransfer !== null || browserTargetState === "loading";

	useEffect(() => {
		const nextId = chooseAvailableId(browserSourceId, readableTargets);
		if (nextId !== browserSourceId) {
			setBrowserSourceId(nextId);
			setBrowserToAmagiPreview(null);
		}
	}, [browserSourceId, readableTargets]);

	useEffect(() => {
		const nextId = chooseAvailableId(amagiTargetId, folders);
		if (nextId !== amagiTargetId) {
			setAmagiTargetId(nextId);
			setBrowserToAmagiPreview(null);
		}
	}, [amagiTargetId, folders]);

	useEffect(() => {
		const nextId = chooseAvailableId(amagiRootId, sourceNodes);
		if (nextId !== amagiRootId) {
			setAmagiRootId(nextId);
			setAmagiToBrowserPreview(null);
		}
	}, [amagiRootId, sourceNodes]);

	useEffect(() => {
		const nextId = chooseAvailableId(browserTargetId, writableTargets);
		if (nextId !== browserTargetId) {
			setBrowserTargetId(nextId);
			setAmagiToBrowserPreview(null);
		}
	}, [browserTargetId, writableTargets]);

	const exclusions = () => ({
		excludePaths: normalizeTransferExclusionLines(excludePaths),
		excludeTitles: normalizeTransferExclusionLines(excludeTitles),
	});

	function updateBrowserSourceId(value: string) {
		setBrowserSourceId(value);
		setBrowserToAmagiPreview(null);
	}

	function updateAmagiTargetId(value: string) {
		setAmagiTargetId(value);
		setBrowserToAmagiPreview(null);
	}

	function updateBrowserToAmagiMode(
		value: "merge_import" | "overwrite_import",
	) {
		setBrowserToAmagiMode(value);
		setBrowserToAmagiPreview(null);
	}

	function updateAmagiRootId(value: string) {
		setAmagiRootId(value);
		setAmagiToBrowserPreview(null);
	}

	function updateBrowserTargetId(value: string) {
		setBrowserTargetId(value);
		setAmagiToBrowserPreview(null);
	}

	function updateAmagiToBrowserMode(
		value: "merge_export" | "overwrite_export",
	) {
		setAmagiToBrowserMode(value);
		setAmagiToBrowserPreview(null);
	}

	function updateExcludePaths(value: string) {
		setExcludePaths(value);
		setBrowserToAmagiPreview(null);
		setAmagiToBrowserPreview(null);
	}

	function updateExcludeTitles(value: string) {
		setExcludeTitles(value);
		setBrowserToAmagiPreview(null);
		setAmagiToBrowserPreview(null);
	}

	async function previewBrowserToAmagi() {
		if (!onPreviewBrowserToAmagi || isBusy) {
			return;
		}
		setActiveTransfer("browser-preview");
		setMessage("");
		setError("");
		try {
			const preview = await onPreviewBrowserToAmagi({
				browserSourceId,
				targetParentId: amagiTargetId,
				mode: browserToAmagiMode,
				...exclusions(),
			});
			setBrowserToAmagiPreview(preview);
			setMessage("Browser to amagi preview is ready.");
		} catch (caught) {
			setError(toNativeTransferErrorMessage(caught));
		} finally {
			setActiveTransfer(null);
		}
	}

	async function applyBrowserToAmagi() {
		if (!browserToAmagiPreview || !onApplyBrowserToAmagi || isBusy) {
			return;
		}
		setActiveTransfer("browser-apply");
		setMessage("");
		setError("");
		try {
			await onApplyBrowserToAmagi(browserToAmagiPreview.previewId);
			setBrowserToAmagiPreview(null);
			setMessage("Browser to amagi transfer applied.");
		} catch (caught) {
			setError(toNativeTransferErrorMessage(caught));
		} finally {
			setActiveTransfer(null);
		}
	}

	async function previewAmagiToBrowser() {
		if (!onPreviewAmagiToBrowser || isBusy) {
			return;
		}
		setActiveTransfer("amagi-preview");
		setMessage("");
		setError("");
		try {
			const pending = await onPreviewAmagiToBrowser({
				rootNodeId: amagiRootId,
				browserTargetId,
				mode: amagiToBrowserMode,
				...exclusions(),
			});
			setAmagiToBrowserPreview(pending);
			setMessage("Amagi to browser preview is ready.");
		} catch (caught) {
			setError(toNativeTransferErrorMessage(caught));
		} finally {
			setActiveTransfer(null);
		}
	}

	async function applyAmagiToBrowser() {
		if (!amagiToBrowserPreview || !onApplyAmagiToBrowser || isBusy) {
			return;
		}
		setActiveTransfer("amagi-apply");
		setMessage("");
		setError("");
		try {
			const summary = await onApplyAmagiToBrowser(amagiToBrowserPreview);
			setAmagiToBrowserPreview({ ...amagiToBrowserPreview, summary });
			setMessage("Amagi to browser transfer applied.");
		} catch (caught) {
			setError(toNativeTransferErrorMessage(caught));
		} finally {
			setActiveTransfer(null);
		}
	}

	return (
		<section
			aria-label="Native browser bookmark transfer"
			style={{
				border: "1px solid var(--border)",
				borderRadius: 8,
				padding: 16,
				display: "grid",
				gap: 14,
			}}
		>
			<header
				style={{ display: "flex", justifyContent: "space-between", gap: 12 }}
			>
				<div>
					<h2 style={{ fontSize: 18, margin: 0 }}>Native bookmark transfer</h2>
					<p
						style={{
							color: "var(--muted-foreground)",
							margin: "4px 0 0",
						}}
					>
						{browserTargetMessage}
					</p>
				</div>
				<Button onClick={onRefreshTargets} type="button">
					Refresh folders
				</Button>
			</header>
			{browserTargetState === "error" ? (
				<p
					role="alert"
					style={{
						border: "1px solid oklch(0.577 0.245 27.325 / 26%)",
						background: "oklch(0.577 0.245 27.325 / 8%)",
						color: "var(--destructive)",
						padding: 10,
					}}
				>
					{browserTargetMessage}
				</p>
			) : null}
			<div className="amagi-grid-2" style={{ alignItems: "start" }}>
				<div
					style={{
						border: "1px solid var(--border)",
						borderRadius: "var(--radius-md)",
						padding: 12,
					}}
				>
					<h3 style={{ marginTop: 0 }}>Browser -&gt; amagi</h3>
					<div>
						<div>Browser source folder</div>
						<SelectControl
							disabled={readableTargets.length === 0 || isBusy}
							value={browserSourceId || undefined}
							onValueChange={updateBrowserSourceId}
							placeholder="No readable folder"
							options={readableTargets.map((target) => ({
								value: target.id,
								label: `${target.path} [${target.rootKind}]`,
							}))}
						/>
					</div>
					<div>
						<div>Amagi target folder</div>
						<SelectControl
							disabled={folders.length === 0 || isBusy}
							value={amagiTargetId || undefined}
							onValueChange={updateAmagiTargetId}
							placeholder="No amagi folder"
							options={folders.map((folder) => ({
								value: folder.id,
								label: folder.title || folder.id,
							}))}
						/>
					</div>
					<div>
						<div>Mode</div>
						<SelectControl
							value={browserToAmagiMode}
							onValueChange={(mode) =>
								updateBrowserToAmagiMode(
									mode as "merge_import" | "overwrite_import",
								)
							}
							options={[
								{
									value: BookmarkTransferMode.MergeImport,
									label: "merge_import",
								},
								{
									value: BookmarkTransferMode.OverwriteImport,
									label: "overwrite_import",
								},
							]}
						/>
					</div>
					<div style={{ display: "flex", gap: 8, marginTop: 10 }}>
						<Button
							disabled={!browserSourceId || !amagiTargetId || isBusy}
							onClick={() => void previewBrowserToAmagi()}
							type="button"
						>
							{activeTransfer === "browser-preview"
								? "Previewing transfer..."
								: "Preview transfer"}
						</Button>
						<Button
							disabled={!browserToAmagiPreview || isBusy}
							onClick={() => void applyBrowserToAmagi()}
							type="button"
						>
							{activeTransfer === "browser-apply"
								? "Applying transfer..."
								: "Apply transfer"}
						</Button>
					</div>
					{browserToAmagiPreview ? (
						<TransferSummaryView summary={browserToAmagiPreview.summary} />
					) : null}
				</div>
				<div
					style={{
						border: "1px solid var(--border)",
						borderRadius: "var(--radius-md)",
						padding: 12,
					}}
				>
					<h3 style={{ marginTop: 0 }}>Amagi -&gt; browser</h3>
					<div>
						<div>Amagi source root</div>
						<SelectControl
							disabled={sourceNodes.length === 0 || isBusy}
							value={amagiRootId || undefined}
							onValueChange={updateAmagiRootId}
							placeholder="No amagi source"
							options={sourceNodes.map((node) => ({
								value: node.id,
								label: node.title || node.id,
							}))}
						/>
					</div>
					<div>
						<div>Browser target folder</div>
						<SelectControl
							disabled={writableTargets.length === 0 || isBusy}
							value={browserTargetId || undefined}
							onValueChange={updateBrowserTargetId}
							placeholder="No writable folder"
							options={writableTargets.map((target) => ({
								value: target.id,
								label: `${target.path} [${target.rootKind}]`,
							}))}
						/>
					</div>
					<div>
						<div>Mode</div>
						<SelectControl
							value={amagiToBrowserMode}
							onValueChange={(mode) =>
								updateAmagiToBrowserMode(
									mode as "merge_export" | "overwrite_export",
								)
							}
							options={[
								{
									value: BookmarkTransferMode.MergeExport,
									label: "merge_export",
								},
								{
									value: BookmarkTransferMode.OverwriteExport,
									label: "overwrite_export",
								},
							]}
						/>
					</div>
					<div style={{ display: "flex", gap: 8, marginTop: 10 }}>
						<Button
							disabled={!amagiRootId || !browserTargetId || isBusy}
							onClick={() => void previewAmagiToBrowser()}
							type="button"
						>
							{activeTransfer === "amagi-preview"
								? "Previewing transfer..."
								: "Preview transfer"}
						</Button>
						<Button
							disabled={!amagiToBrowserPreview || isBusy}
							onClick={() => void applyAmagiToBrowser()}
							type="button"
						>
							{activeTransfer === "amagi-apply"
								? "Applying transfer..."
								: "Apply transfer"}
						</Button>
					</div>
					{amagiToBrowserPreview ? (
						<TransferSummaryView summary={amagiToBrowserPreview.summary} />
					) : null}
				</div>
			</div>
			<div style={{ display: "grid", gap: 8 }}>
				<div className="field-control">
					<div>Exclude paths</div>
					<Textarea
						onChange={(event) => updateExcludePaths(event.currentTarget.value)}
						placeholder="Bookmarks Toolbar/work"
						value={excludePaths}
					/>
				</div>
				<div className="field-control">
					<div>Exclude titles</div>
					<Textarea
						onChange={(event) => updateExcludeTitles(event.currentTarget.value)}
						placeholder="work"
						value={excludeTitles}
					/>
				</div>
			</div>
			{message ? (
				<p className="m-0 text-sm text-muted-foreground">{message}</p>
			) : null}
			{error ? (
				<p role="alert" className="m-0 text-sm text-destructive">
					{error}
				</p>
			) : null}
		</section>
	);
}

function TransferSummaryView({
	summary,
}: {
	summary: BookmarkTransferSummary;
}) {
	return (
		<ul style={{ marginBottom: 0 }}>
			<li>Folders created: {summary.foldersCreated}</li>
			<li>Bookmarks created: {summary.bookmarksCreated}</li>
			<li>Nodes updated: {summary.nodesUpdated}</li>
			<li>Nodes deleted: {summary.nodesDeleted}</li>
			<li>Nodes skipped: {summary.nodesSkipped}</li>
			<li>Duplicates merged: {summary.duplicatesMerged}</li>
			<li>Excluded subtrees: {summary.excludedSubtrees}</li>
			{summary.warnings.map((warning) => (
				<li key={warning}>{warning}</li>
			))}
		</ul>
	);
}

function chooseAvailableId<T extends { id: string }>(
	current: string,
	candidates: T[],
): string {
	if (current && candidates.some((candidate) => candidate.id === current)) {
		return current;
	}
	return candidates[0]?.id ?? "";
}

function nativeSelector(options: {
	libraryId: string;
	rootNodeId: string;
	target: BrowserBookmarkTargetView;
	excludePaths: string[];
	excludeTitles: string[];
}): BookmarkTransferSelector {
	return {
		libraryId: options.libraryId,
		rootNodeId: options.rootNodeId,
		targetParentId: null,
		browserRootKind: options.target.rootKind,
		browserFolderId: options.target.id,
		browserFolderPath: options.target.path,
		excludeNodeIds: [],
		excludePaths: options.excludePaths,
		excludeTitles: options.excludeTitles,
	};
}

export function toNativeTransferErrorMessage(error: unknown): string {
	if (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		typeof error.code === "string" &&
		"message" in error &&
		typeof error.message === "string"
	) {
		return `${error.code}: ${error.message}`;
	}
	return error instanceof Error ? error.message : String(error);
}

interface DashboardLibraryView {
	id: string;
	kind: string;
	name: string;
	currentRevisionClock: number;
	createdAt?: string;
	updatedAt?: string;
}

interface DashboardBookmarkNodeView {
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

interface DashboardLibraryTreeView {
	library: DashboardLibraryView;
	nodes: DashboardBookmarkNodeView[];
}

export interface ExtensionBookmarkTreeQueryResult {
	message: string;
	state: "loading" | "empty" | "error" | "ready";
	tree: BookmarkTreeViewModel | null;
}

export function extensionBookmarkTreeQueryKey(
	config: ExtensionConfig,
	authState: ExtensionAuthState,
) {
	return [
		"extension",
		"bookmark-tree",
		config.apiBaseUrl,
		config.oidcSource,
		config.devBearerToken,
		authState.status,
		authState.usesDevBearerFallback,
	] as const;
}

export async function loadExtensionBookmarkTreeQuery(
	config: ExtensionConfig,
	authorizationHeader: string | null,
	unauthenticatedMessage: string,
	fetchImpl: typeof fetch = fetch,
): Promise<ExtensionBookmarkTreeQueryResult> {
	if (!authorizationHeader) {
		return {
			message: unauthenticatedMessage,
			state: "empty",
			tree: null,
		};
	}
	const tree = await loadExtensionBookmarkTree(
		config,
		authorizationHeader,
		fetchImpl,
	);
	return {
		message: tree
			? `Loaded bookmark library ${tree.library.name}.`
			: "No normal bookmark library is available.",
		state: tree ? "ready" : "empty",
		tree,
	};
}

export async function loadExtensionBookmarkTree(
	config: ExtensionConfig,
	authorizationHeader: string,
	fetchImpl: typeof fetch = fetch,
): Promise<BookmarkTreeViewModel | null> {
	const libraries = await requestDashboard<DashboardLibraryView[]>(
		config,
		authorizationHeader,
		"/api/v1/dashboard/libraries",
		fetchImpl,
	);
	const library = libraries.find((candidate) => candidate.kind === "normal");
	if (!library) {
		return null;
	}
	return requestDashboard<DashboardLibraryTreeView>(
		config,
		authorizationHeader,
		`/api/v1/dashboard/libraries/${library.id}/tree`,
		fetchImpl,
	);
}

export async function requestDashboard<T>(
	config: ExtensionConfig,
	authorizationHeader: string,
	path: string,
	fetchImpl: typeof fetch,
	init: RequestInit = { method: "GET" },
): Promise<T> {
	const response = await fetchImpl(
		new URL(path, normalizeBaseUrl(config.apiBaseUrl)),
		{
			...init,
			headers: {
				accept: "application/json",
				authorization: authorizationHeader,
				"x-amagi-oidc-source": config.oidcSource,
				...(init.method === "POST"
					? { "content-type": "application/json" }
					: {}),
				...(init.headers ?? {}),
			},
		},
	);
	const text = await response.text();
	if (!response.ok) {
		const parsed = text ? tryParseJson(text) : null;
		if (isDashboardErrorPayload(parsed)) {
			throw Object.assign(new Error(parsed.message), {
				code: parsed.code,
				source: parsed.source,
			});
		}
		throw new Error(text || `${response.status} ${response.statusText}`);
	}
	return JSON.parse(text) as T;
}

function normalizeBaseUrl(value: string): string {
	return value.endsWith("/") ? value : `${value}/`;
}

function tryParseJson(value: string): unknown | null {
	try {
		return JSON.parse(value) as unknown;
	} catch {
		return null;
	}
}

function isDashboardErrorPayload(
	value: unknown,
): value is { code: string; message: string; source: string | null } {
	return (
		typeof value === "object" &&
		value !== null &&
		"code" in value &&
		typeof value.code === "string" &&
		"message" in value &&
		typeof value.message === "string" &&
		"source" in value &&
		(typeof value.source === "string" || value.source === null)
	);
}
