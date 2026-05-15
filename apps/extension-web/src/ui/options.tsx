import {
	BookmarkManager,
	type BookmarkNodeType,
	type BookmarkTreeViewModel,
	type HtmlExportInput,
	type HtmlExportViewModel,
	type HtmlImportApplyViewModel,
	type HtmlImportPreviewInput,
	type HtmlImportPreviewViewModel,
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
	discoverBrowserBookmarkTargets,
	loadBrowserBookmarkSubtree,
	previewBrowserTransfer,
} from "@ethaxon/amagi-webext";
import { useEffect, useState } from "react";
import { browser } from "wxt/browser";

import {
	clearExtensionAuth,
	loadBrowserExtensionConfig,
	loadExtensionAuthState,
	resolveExtensionAuthorizationHeader,
	saveBrowserExtensionConfig,
	startExtensionLogin,
} from "../extension/runtime";
import {
	defaultExtensionConfig,
	type ExtensionAuthState,
	type ExtensionConfig,
	validateExtensionConfig,
} from "../extension/state";

const defaultAuthState: ExtensionAuthState = {
	status: "unauthenticated",
	message: "Checking local extension auth state...",
	displayName: null,
	subject: null,
	usesDevBearerFallback: false,
};

export function OptionsApp() {
	const [config, setConfig] = useState<ExtensionConfig>(defaultExtensionConfig);
	const [authState, setAuthState] =
		useState<ExtensionAuthState>(defaultAuthState);
	const [status, setStatus] = useState("Loading options...");
	const [bookmarkState, setBookmarkState] = useState<
		"loading" | "empty" | "error" | "ready"
	>("loading");
	const [bookmarkTree, setBookmarkTree] =
		useState<BookmarkTreeViewModel | null>(null);
	const [selectedBookmarkNodeId, setSelectedBookmarkNodeId] = useState<
		string | null
	>(null);
	const [bookmarkMessage, setBookmarkMessage] = useState(
		"Loading amagi bookmarks...",
	);
	const [browserTargets, setBrowserTargets] = useState<
		BrowserBookmarkTargetView[]
	>([]);
	const [browserTargetState, setBrowserTargetState] = useState<
		"loading" | "error" | "ready"
	>("loading");
	const [browserTargetMessage, setBrowserTargetMessage] = useState(
		"Loading native browser bookmark folders...",
	);

	// biome-ignore lint/correctness/useExhaustiveDependencies: options bootstrap intentionally runs once against extension storage.
	useEffect(() => {
		void loadBrowserExtensionConfig(browser)
			.then(async (nextConfig) => {
				setConfig(nextConfig);
				const nextAuthState = await loadExtensionAuthState(browser);
				setAuthState(nextAuthState);
				setStatus("Loaded local extension config.");
				await refreshNativeBookmarkTargets();
				await refreshBookmarks(nextConfig);
			})
			.catch((error: unknown) => {
				setStatus(error instanceof Error ? error.message : String(error));
				setBookmarkState("error");
			});
	}, []);

	return (
		<main
			style={{
				fontFamily: "ui-sans-serif, system-ui",
				padding: 24,
				maxWidth: 640,
			}}
		>
			<h1 style={{ marginTop: 0 }}>Amagi Extension Options</h1>
			<p style={{ color: "#555" }}>
				This options page is the primary extension auth surface. Use the
				SecurityDept backend-oidc flow here, and keep the bearer token field as
				an advanced fallback only.
			</p>
			<section
				style={{
					border: "1px solid #ddd",
					borderRadius: 12,
					padding: 16,
					marginBottom: 20,
					background: "#faf8f3",
				}}
			>
				<div style={{ display: "grid", gap: 8 }}>
					<strong>Auth Status: {authState.status}</strong>
					<span style={{ color: "#555" }}>{authState.message}</span>
					{authState.displayName ? <span>{authState.displayName}</span> : null}
					{authState.subject ? (
						<code style={{ fontSize: 12 }}>{authState.subject}</code>
					) : null}
				</div>
				<div
					style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 16 }}
				>
					<button onClick={() => void handleLogin()} type="button">
						Login with Dex
					</button>
					<button onClick={() => void handleClearAuth()} type="button">
						Clear Auth
					</button>
				</div>
			</section>
			<BookmarkManager
				layout="extension-panel"
				state={bookmarkState}
				selectedNodeId={selectedBookmarkNodeId}
				tree={bookmarkTree}
				errorMessage={bookmarkMessage}
				readOnly
				onRefresh={() => void refreshBookmarks(config)}
				onSelectNode={setSelectedBookmarkNodeId}
				onPreviewHtmlImport={(input) => previewHtmlImport(input)}
				onApplyHtmlImport={(previewId) => applyHtmlImport(previewId)}
				onExportHtml={(input) => exportHtml(input)}
			/>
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
			<form
				onSubmit={(event) => {
					event.preventDefault();
					void saveOptions();
				}}
				style={{ display: "grid", gap: 16 }}
			>
				<label>
					<div>API Base URL</div>
					<input
						onChange={(event) =>
							setConfig((current) => ({
								...current,
								apiBaseUrl: event.currentTarget.value,
							}))
						}
						style={{ width: "100%" }}
						value={config.apiBaseUrl}
					/>
				</label>
				<label>
					<div>OIDC Source</div>
					<input
						onChange={(event) =>
							setConfig((current) => ({
								...current,
								oidcSource: event.currentTarget.value,
							}))
						}
						style={{ width: "100%" }}
						value={config.oidcSource}
					/>
				</label>
				<details>
					<summary>Advanced Dev Fallback</summary>
					<div style={{ display: "grid", gap: 12, marginTop: 12 }}>
						<p style={{ color: "#555", margin: 0 }}>
							Only use this token field when debugging frontend auth issues. The
							normal happy path should use Login with Dex.
						</p>
						<label>
							<div>Dev Bearer Token Placeholder</div>
							<input
								onChange={(event) =>
									setConfig((current) => ({
										...current,
										devBearerToken: event.currentTarget.value,
									}))
								}
								style={{ width: "100%" }}
								value={config.devBearerToken}
							/>
						</label>
					</div>
				</details>
				<button style={{ width: 180, padding: 10 }} type="submit">
					Save Options
				</button>
			</form>
			<p style={{ color: "#666", marginTop: 16 }}>{status}</p>
		</main>
	);

	async function saveOptions() {
		try {
			await saveBrowserExtensionConfig(browser, config);
			const nextAuthState = await loadExtensionAuthState(browser);
			setAuthState(nextAuthState);
			setStatus("Saved local extension config.");
			await refreshBookmarks(config);
		} catch (error: unknown) {
			setStatus(error instanceof Error ? error.message : String(error));
			setBookmarkState("error");
		}
	}

	async function handleLogin() {
		try {
			await startExtensionLogin(browser);
			setStatus("Opened the extension login flow in a new tab.");
		} catch (error: unknown) {
			setStatus(error instanceof Error ? error.message : String(error));
		}
	}

	async function handleClearAuth() {
		try {
			await clearExtensionAuth(browser);
			setAuthState(await loadExtensionAuthState(browser));
			setStatus("Cleared local extension auth state.");
			setBookmarkTree(null);
			setSelectedBookmarkNodeId(null);
			setBookmarkState("empty");
		} catch (error: unknown) {
			setStatus(error instanceof Error ? error.message : String(error));
		}
	}

	async function refreshBookmarks(nextConfig: ExtensionConfig) {
		const validatedConfig = validateExtensionConfig(nextConfig);
		if (!validatedConfig.isValid) {
			setBookmarkState("error");
			setBookmarkMessage(validatedConfig.message);
			return;
		}

		setBookmarkState("loading");
		setBookmarkMessage("Loading amagi bookmarks...");
		try {
			const authorizationHeader = await resolveExtensionAuthorizationHeader(
				browser,
				validatedConfig.config,
			);
			if (!authorizationHeader) {
				setBookmarkTree(null);
				setSelectedBookmarkNodeId(null);
				setBookmarkState("empty");
				setBookmarkMessage(
					"Log in or configure the advanced dev bearer fallback to load amagi bookmarks.",
				);
				return;
			}
			const tree = await loadExtensionBookmarkTree(
				validatedConfig.config,
				authorizationHeader,
			);
			setBookmarkTree(tree);
			setSelectedBookmarkNodeId(tree?.nodes[0]?.id ?? null);
			setBookmarkState(tree ? "ready" : "empty");
			setBookmarkMessage(
				tree
					? `Loaded bookmark library ${tree.library.name}.`
					: "No normal bookmark library is available.",
			);
		} catch (error: unknown) {
			setBookmarkState("error");
			setBookmarkMessage(
				error instanceof Error ? error.message : String(error),
			);
		}
	}

	async function refreshNativeBookmarkTargets() {
		setBrowserTargetState("loading");
		setBrowserTargetMessage("Loading native browser bookmark folders...");
		try {
			const targets = await discoverBrowserBookmarkTargets(browser);
			setBrowserTargets(targets);
			setBrowserTargetState("ready");
			setBrowserTargetMessage(
				targets.length > 0
					? `Loaded ${targets.length} native browser bookmark target(s).`
					: "No native browser bookmark folders are available.",
			);
		} catch (error: unknown) {
			setBrowserTargets([]);
			setBrowserTargetState("error");
			setBrowserTargetMessage(toNativeTransferErrorMessage(error));
		}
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
		setBookmarkTree(applied);
		setSelectedBookmarkNodeId(applied.nodes[0]?.id ?? null);
		setBookmarkState(applied.nodes.length === 0 ? "empty" : "ready");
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
				border: "1px solid #d6dde8",
				borderRadius: 8,
				padding: 16,
				marginTop: 20,
				marginBottom: 20,
				display: "grid",
				gap: 14,
			}}
		>
			<header
				style={{ display: "flex", justifyContent: "space-between", gap: 12 }}
			>
				<div>
					<h2 style={{ fontSize: 18, margin: 0 }}>Native bookmark transfer</h2>
					<p style={{ color: "#555", margin: "4px 0 0" }}>
						{browserTargetMessage}
					</p>
				</div>
				<button onClick={onRefreshTargets} type="button">
					Refresh folders
				</button>
			</header>
			{browserTargetState === "error" ? (
				<p
					role="alert"
					style={{
						border: "1px solid #f4b4b4",
						background: "#fff1f1",
						color: "#8a1f1f",
						padding: 10,
					}}
				>
					{browserTargetMessage}
				</p>
			) : null}
			<div style={{ display: "grid", gap: 12, gridTemplateColumns: "1fr 1fr" }}>
				<div
					style={{ border: "1px solid #e1e5ec", borderRadius: 8, padding: 12 }}
				>
					<h3 style={{ marginTop: 0 }}>Browser -&gt; amagi</h3>
					<label>
						<div>Browser source folder</div>
						<select
							value={browserSourceId}
							onChange={(event) =>
								updateBrowserSourceId(event.currentTarget.value)
							}
						>
							{readableTargets.map((target) => (
								<option key={target.id} value={target.id}>
									{target.path} [{target.rootKind}]
								</option>
							))}
						</select>
					</label>
					<label>
						<div>Amagi target folder</div>
						<select
							value={amagiTargetId}
							onChange={(event) =>
								updateAmagiTargetId(event.currentTarget.value)
							}
						>
							{folders.map((folder) => (
								<option key={folder.id} value={folder.id}>
									{folder.title || folder.id}
								</option>
							))}
						</select>
					</label>
					<label>
						<div>Mode</div>
						<select
							value={browserToAmagiMode}
							onChange={(event) =>
								updateBrowserToAmagiMode(
									event.currentTarget.value as
										| "merge_import"
										| "overwrite_import",
								)
							}
						>
							<option value={BookmarkTransferMode.MergeImport}>
								merge_import
							</option>
							<option value={BookmarkTransferMode.OverwriteImport}>
								overwrite_import
							</option>
						</select>
					</label>
					<div style={{ display: "flex", gap: 8, marginTop: 10 }}>
						<button
							disabled={!browserSourceId || !amagiTargetId || isBusy}
							onClick={() => void previewBrowserToAmagi()}
							type="button"
						>
							{activeTransfer === "browser-preview"
								? "Previewing transfer..."
								: "Preview transfer"}
						</button>
						<button
							disabled={!browserToAmagiPreview || isBusy}
							onClick={() => void applyBrowserToAmagi()}
							type="button"
						>
							{activeTransfer === "browser-apply"
								? "Applying transfer..."
								: "Apply transfer"}
						</button>
					</div>
					{browserToAmagiPreview ? (
						<TransferSummaryView summary={browserToAmagiPreview.summary} />
					) : null}
				</div>
				<div
					style={{ border: "1px solid #e1e5ec", borderRadius: 8, padding: 12 }}
				>
					<h3 style={{ marginTop: 0 }}>Amagi -&gt; browser</h3>
					<label>
						<div>Amagi source root</div>
						<select
							value={amagiRootId}
							onChange={(event) => updateAmagiRootId(event.currentTarget.value)}
						>
							{sourceNodes.map((node) => (
								<option key={node.id} value={node.id}>
									{node.title || node.id}
								</option>
							))}
						</select>
					</label>
					<label>
						<div>Browser target folder</div>
						<select
							value={browserTargetId}
							onChange={(event) =>
								updateBrowserTargetId(event.currentTarget.value)
							}
						>
							{writableTargets.map((target) => (
								<option key={target.id} value={target.id}>
									{target.path} [{target.rootKind}]
								</option>
							))}
						</select>
					</label>
					<label>
						<div>Mode</div>
						<select
							value={amagiToBrowserMode}
							onChange={(event) =>
								updateAmagiToBrowserMode(
									event.currentTarget.value as
										| "merge_export"
										| "overwrite_export",
								)
							}
						>
							<option value={BookmarkTransferMode.MergeExport}>
								merge_export
							</option>
							<option value={BookmarkTransferMode.OverwriteExport}>
								overwrite_export
							</option>
						</select>
					</label>
					<div style={{ display: "flex", gap: 8, marginTop: 10 }}>
						<button
							disabled={!amagiRootId || !browserTargetId || isBusy}
							onClick={() => void previewAmagiToBrowser()}
							type="button"
						>
							{activeTransfer === "amagi-preview"
								? "Previewing transfer..."
								: "Preview transfer"}
						</button>
						<button
							disabled={!amagiToBrowserPreview || isBusy}
							onClick={() => void applyAmagiToBrowser()}
							type="button"
						>
							{activeTransfer === "amagi-apply"
								? "Applying transfer..."
								: "Apply transfer"}
						</button>
					</div>
					{amagiToBrowserPreview ? (
						<TransferSummaryView summary={amagiToBrowserPreview.summary} />
					) : null}
				</div>
			</div>
			<div style={{ display: "grid", gap: 8 }}>
				<label>
					<div>Exclude paths</div>
					<textarea
						onChange={(event) => updateExcludePaths(event.currentTarget.value)}
						placeholder="Bookmarks Toolbar/work"
						value={excludePaths}
					/>
				</label>
				<label>
					<div>Exclude titles</div>
					<textarea
						onChange={(event) => updateExcludeTitles(event.currentTarget.value)}
						placeholder="work"
						value={excludeTitles}
					/>
				</label>
			</div>
			{message ? (
				<p style={{ color: "#335c27", margin: 0 }}>{message}</p>
			) : null}
			{error ? (
				<p role="alert" style={{ color: "#8a1f1f", margin: 0 }}>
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
