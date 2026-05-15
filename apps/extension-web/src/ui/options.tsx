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

	// biome-ignore lint/correctness/useExhaustiveDependencies: options bootstrap intentionally runs once against extension storage.
	useEffect(() => {
		void loadBrowserExtensionConfig(browser)
			.then(async (nextConfig) => {
				setConfig(nextConfig);
				const nextAuthState = await loadExtensionAuthState(browser);
				setAuthState(nextAuthState);
				setStatus("Loaded local extension config.");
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
		throw new Error(text || `${response.status} ${response.statusText}`);
	}
	return JSON.parse(text) as T;
}

function normalizeBaseUrl(value: string): string {
	return value.endsWith("/") ? value : `${value}/`;
}
