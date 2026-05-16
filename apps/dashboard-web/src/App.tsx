import { AmagiAuthHost } from "@ethaxon/amagi-auth-client";
import {
	type AmagiAuthClient,
	createAmagiAuthClient,
} from "@ethaxon/amagi-auth-client/web";
import {
	AmagiAppShell,
	Badge,
	type BookmarkCreateNodeInput,
	BookmarkManager,
	type BookmarkMoveNodeInput,
	type BookmarkUpdateNodeInput,
	Button,
	Checkbox,
	Field,
	type HtmlExportInput,
	type HtmlImportPreviewInput,
	Input,
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
	Textarea,
} from "@ethaxon/amagi-bookmark-ui";
import {
	createCollection,
	localOnlyCollectionOptions,
	useLiveQuery,
} from "@tanstack/react-db";
import { useForm } from "@tanstack/react-form";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import {
	type ColumnDef,
	flexRender,
	getCoreRowModel,
	useReactTable,
} from "@tanstack/react-table";
import { atom, useAtom } from "jotai";
import { startTransition, useEffect, useMemo, useState } from "react";

import {
	createDashboardApiClient,
	type DashboardApiErrorPayload,
	type LibraryTreeView,
	type LibraryView,
	type SyncProfileDetailView,
} from "./api";
import {
	dashboardLibrariesQueryOptions,
	dashboardLibraryTreeQueryOptions,
	dashboardQueryKeys,
	dashboardSyncProfilesQueryOptions,
} from "./app/query-options";
import {
	type DashboardRouteId,
	dashboardShellRoutes,
	pathToRouteId,
	routeIdToPath,
} from "./app/route-model";
import {
	CONFLICT_POLICIES,
	type ConflictPolicy,
	DEFAULT_DIRECTIONS,
	type DefaultDirection,
	RULE_ACTIONS,
	RULE_MATCHER_TYPES,
	type RuleAction,
	type RuleMatcherType,
} from "./constants";
import { DashboardRoutePanel } from "./routes/route-panels";
import {
	type DashboardConnectionConfig,
	defaultDashboardConnectionConfig,
	loadDashboardConnectionConfig,
	saveDashboardConnectionConfig,
	validateDashboardConnectionConfig,
} from "./state";

interface RuleDraft {
	ruleOrder: number;
	action: RuleAction;
	matcherType: RuleMatcherType;
	matcherValue: string;
}

interface TargetDraft {
	platform: string;
	deviceType: string;
	deviceId: string;
	browserFamily: string;
	browserClientId: string;
}

type SyncTargetRow = SyncProfileDetailView["targets"][number];
type SyncRuleRow = SyncProfileDetailView["rules"][number];

const dashboardDensityAtom = atom<"comfortable" | "compact">("comfortable");

const defaultTargetDraft: TargetDraft = {
	platform: "",
	deviceType: "",
	deviceId: "",
	browserFamily: "",
	browserClientId: "",
};

const NO_LIBRARY_SELECT_VALUE = "__amagi_no_library__";

function ruleToDraft(rule: SyncRuleRow): RuleDraft {
	return {
		ruleOrder: rule.ruleOrder,
		action: rule.action,
		matcherType: rule.matcherType,
		matcherValue: rule.matcherValue,
	};
}

function SelectControl({
	"aria-label": ariaLabel,
	disabled,
	id,
	onValueChange,
	options,
	placeholder = "Select an option",
	value,
}: {
	"aria-label"?: string;
	disabled?: boolean;
	id?: string;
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
			<SelectTrigger aria-label={ariaLabel} id={id}>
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

const DASHBOARD_POST_AUTH_REDIRECT_STORAGE_KEY =
	"amagi.dashboard.post-auth-redirect";

const AuthPanelStatus = {
	Loading: "loading",
	Authenticated: "authenticated",
	Unauthenticated: "unauthenticated",
	Error: "error",
} as const;

type AuthPanelStatus = (typeof AuthPanelStatus)[keyof typeof AuthPanelStatus];

export function App() {
	const queryClient = useQueryClient();
	const [authClient, setAuthClient] = useState<AmagiAuthClient>(() =>
		createDashboardAuthClient(defaultDashboardConnectionConfig),
	);
	const [authStatus, setAuthStatus] = useState<AuthPanelStatus>(
		AuthPanelStatus.Loading,
	);
	const [authMessage, setAuthMessage] = useState(
		"Checking local token-set auth state...",
	);
	const [authAuthorizationHeader, setAuthAuthorizationHeader] = useState<
		string | null
	>(null);
	const [authDisplayName, setAuthDisplayName] = useState<string | null>(null);
	const [authSubject, setAuthSubject] = useState<string | null>(null);
	const [currentPathname, setCurrentPathname] = useState(
		() => globalThis.location.pathname,
	);
	const [connectionConfig, setConnectionConfig] =
		useState<DashboardConnectionConfig>(defaultDashboardConnectionConfig);
	const [selectedProfileId, setSelectedProfileId] = useState<string | null>(
		null,
	);
	const [selectedLibraryId, setSelectedLibraryId] = useState<string | null>(
		null,
	);
	const [bookmarkState, setBookmarkState] = useState<
		"loading" | "empty" | "error" | "ready"
	>("empty");
	const [selectedBookmarkNodeId, setSelectedBookmarkNodeId] = useState<
		string | null
	>(null);
	const [connectionMessage, setConnectionMessage] = useState(
		"Load a dev sync profile list to start editing policy.",
	);
	const [lastError, setLastError] = useState<DashboardApiErrorPayload | null>(
		null,
	);
	const [isLoading, setIsLoading] = useState(false);
	const [createProfileName, setCreateProfileName] =
		useState("Desktop Browsers");
	const [createProfileDirection, setCreateProfileDirection] =
		useState<DefaultDirection>("bidirectional");
	const [profileDraftName, setProfileDraftName] = useState("");
	const [profileDraftEnabled, setProfileDraftEnabled] = useState(true);
	const [profileDraftDirection, setProfileDraftDirection] =
		useState<DefaultDirection>("bidirectional");
	const [profileDraftConflictPolicy, setProfileDraftConflictPolicy] =
		useState<ConflictPolicy>("manual");
	const [targetDraft, setTargetDraft] =
		useState<TargetDraft>(defaultTargetDraft);
	const [newRuleDraft, setNewRuleDraft] = useState<RuleDraft>({
		ruleOrder: 10,
		action: "include",
		matcherType: "tag",
		matcherValue: "",
	});
	const [ruleDrafts, setRuleDrafts] = useState<Record<string, RuleDraft>>({});
	const navigate = useNavigate();
	const pathname = useRouterState({
		select: (state) => state.location.pathname,
	});
	const activeDashboardRoute = pathToRouteId(pathname);

	const [density, setDensity] = useAtom(dashboardDensityAtom);
	const hasDevBearerFallback =
		connectionConfig.devBearerToken.trim().length > 0;
	const canCallDashboardApi =
		authAuthorizationHeader !== null || hasDevBearerFallback;
	const isCallbackPath = currentPathname === authClient.paths.callbackPath;
	const dashboardApiClient = useMemo(() => {
		const validation = validateDashboardConnectionConfig(connectionConfig);
		return createDashboardApiClient({
			connection: validation.isValid
				? validation.config
				: defaultDashboardConnectionConfig,
			authorizationHeader: resolveAuthorizationHeader(
				authAuthorizationHeader,
				connectionConfig.devBearerToken,
			),
		});
	}, [authAuthorizationHeader, connectionConfig]);
	const profilesQuery = useQuery({
		...dashboardSyncProfilesQueryOptions(dashboardApiClient),
		enabled: false,
	});
	const librariesQuery = useQuery({
		...dashboardLibrariesQueryOptions(dashboardApiClient),
		enabled: false,
	});
	const selectedLibraryTreeQuery = useQuery({
		...dashboardLibraryTreeQueryOptions(
			dashboardApiClient,
			selectedLibraryId ?? "",
		),
		enabled: false,
	});
	const profiles = profilesQuery.data ?? [];
	const libraries = librariesQuery.data ?? [];
	const bookmarkTree = selectedLibraryId
		? (selectedLibraryTreeQuery.data ?? null)
		: null;
	const selectedProfile =
		profiles.find((profile) => profile.id === selectedProfileId) ?? null;
	const loadProfilesMutation = useMutation({
		mutationFn: () => handleLoadProfiles(),
	});
	const createProfileMutation = useMutation({
		mutationFn: (input: { defaultDirection: DefaultDirection; name: string }) =>
			handleCreateProfile(input),
	});
	const createProfileForm = useForm({
		defaultValues: {
			name: createProfileName,
			defaultDirection: createProfileDirection,
		},
		onSubmit: async ({ value }) => {
			setCreateProfileName(value.name);
			setCreateProfileDirection(value.defaultDirection);
			await createProfileMutation.mutateAsync(value);
		},
	});
	const targetCollection = useMemo(
		() =>
			createCollection(
				localOnlyCollectionOptions<SyncTargetRow, string>({
					getKey: (target) => target.id,
					initialData: selectedProfile?.targets ?? [],
				}),
			),
		[selectedProfile?.targets],
	);
	const liveTargets = useLiveQuery(
		(query) => query.from({ targets: targetCollection }),
		[targetCollection],
	);
	const targetRows = liveTargets.data ?? selectedProfile?.targets ?? [];
	// biome-ignore lint/correctness/useExhaustiveDependencies: table action handlers are function declarations that read current component state when invoked.
	const targetColumns = useMemo<ColumnDef<SyncTargetRow>[]>(
		() => [
			{
				accessorKey: "platform",
				header: "Platform",
				cell: ({ row }) => row.original.platform ?? "-",
			},
			{
				accessorKey: "deviceType",
				header: "Device Type",
				cell: ({ row }) => row.original.deviceType ?? "-",
			},
			{
				accessorKey: "deviceId",
				header: "Device ID",
				cell: ({ row }) => (
					<span className="mono">{row.original.deviceId ?? "-"}</span>
				),
			},
			{
				accessorKey: "browserFamily",
				header: "Browser",
				cell: ({ row }) => row.original.browserFamily ?? "-",
			},
			{
				accessorKey: "browserClientId",
				header: "Browser Client",
				cell: ({ row }) => (
					<span className="mono">{row.original.browserClientId ?? "-"}</span>
				),
			},
			{
				id: "actions",
				header: "",
				cell: ({ row }) => (
					<Button
						disabled={isLoading || !canCallDashboardApi}
						onClick={() => void handleDeleteTarget(row.original.id)}
						type="button"
					>
						Delete
					</Button>
				),
			},
		],
		[canCallDashboardApi, isLoading],
	);
	const targetTable = useReactTable({
		columns: targetColumns,
		data: targetRows,
		getCoreRowModel: getCoreRowModel(),
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: table action handlers are function declarations that read current component state when invoked.
	const ruleColumns = useMemo<ColumnDef<SyncRuleRow>[]>(
		() => [
			{
				header: "Order",
				cell: ({ row }) => {
					const rule = row.original;
					const draft = ruleDrafts[rule.id] ?? ruleToDraft(rule);
					return (
						<Input
							aria-label={`Order for ${rule.id}`}
							type="number"
							value={draft.ruleOrder}
							onChange={(event) => {
								const ruleOrder = Number(event.currentTarget.value);
								setRuleDrafts((current) => ({
									...current,
									[rule.id]: {
										...draft,
										ruleOrder,
									},
								}));
							}}
						/>
					);
				},
			},
			{
				header: "Action",
				cell: ({ row }) => {
					const rule = row.original;
					const draft = ruleDrafts[rule.id] ?? ruleToDraft(rule);
					return (
						<SelectControl
							aria-label={`Action for ${rule.id}`}
							value={draft.action}
							onValueChange={(value) => {
								const action = value as RuleAction;
								setRuleDrafts((current) => ({
									...current,
									[rule.id]: {
										...draft,
										action,
									},
								}));
							}}
							options={RULE_ACTIONS.map((action) => ({
								value: action,
								label: action,
							}))}
						/>
					);
				},
			},
			{
				header: "Matcher",
				cell: ({ row }) => {
					const rule = row.original;
					const draft = ruleDrafts[rule.id] ?? ruleToDraft(rule);
					return (
						<SelectControl
							aria-label={`Matcher for ${rule.id}`}
							value={draft.matcherType}
							onValueChange={(value) => {
								const matcherType = value as RuleMatcherType;
								setRuleDrafts((current) => ({
									...current,
									[rule.id]: {
										...draft,
										matcherType,
									},
								}));
							}}
							options={RULE_MATCHER_TYPES.map((matcherType) => ({
								value: matcherType,
								label: matcherType,
							}))}
						/>
					);
				},
			},
			{
				header: "Value",
				cell: ({ row }) => {
					const rule = row.original;
					const draft = ruleDrafts[rule.id] ?? ruleToDraft(rule);
					return (
						<Input
							aria-label={`Value for ${rule.id}`}
							value={draft.matcherValue}
							onChange={(event) => {
								const matcherValue = event.currentTarget.value;
								setRuleDrafts((current) => ({
									...current,
									[rule.id]: {
										...draft,
										matcherValue,
									},
								}));
							}}
						/>
					);
				},
			},
			{
				id: "actions",
				header: "",
				cell: ({ row }) => (
					<div className="button-cluster">
						<Button
							disabled={isLoading || !canCallDashboardApi}
							onClick={() => void handleSaveRule(row.original.id)}
							type="button"
						>
							Save
						</Button>
						<Button
							disabled={isLoading || !canCallDashboardApi}
							onClick={() => void handleDeleteRule(row.original.id)}
							type="button"
						>
							Delete
						</Button>
					</div>
				),
			},
		],
		[canCallDashboardApi, isLoading, ruleDrafts],
	);
	const ruleTable = useReactTable({
		columns: ruleColumns,
		data: selectedProfile?.rules ?? [],
		getCoreRowModel: getCoreRowModel(),
	});

	useEffect(() => {
		setConnectionConfig(loadDashboardConnectionConfig(globalThis.localStorage));
	}, []);

	useEffect(() => {
		setAuthClient(
			createDashboardAuthClient({
				apiBaseUrl: connectionConfig.apiBaseUrl,
				oidcSource: connectionConfig.oidcSource,
			}),
		);
	}, [connectionConfig.apiBaseUrl, connectionConfig.oidcSource]);

	useEffect(() => {
		let cancelled = false;

		setAuthStatus("loading");
		setAuthMessage(
			isCallbackPath
				? "Completing backend-oidc callback..."
				: "Checking local token-set auth state...",
		);

		void authClient
			.ensureReady()
			.then(async (snapshot) => {
				if (cancelled) {
					return;
				}

				const authorizationHeader = authClient.authorizationHeader();
				setAuthAuthorizationHeader(authorizationHeader);

				if (!snapshot || !authorizationHeader) {
					setAuthStatus("unauthenticated");
					setAuthDisplayName(null);
					setAuthSubject(null);
					setAuthMessage(
						hasDevBearerFallback
							? "Not signed in. Advanced dev bearer fallback is configured for debugging."
							: "Sign in with Dex amagi/amagi to call Dashboard APIs.",
					);
					return;
				}

				await authClient.loadBoundUserInfo();

				if (cancelled) {
					return;
				}

				setAuthStatus("authenticated");
				setAuthDisplayName(readPrincipalDisplayName(snapshot));
				setAuthSubject(readPrincipalSubject(snapshot));
				setAuthMessage(
					"Authenticated via backend-oidc token-set. Dashboard API calls now use the SDK bearer principal.",
				);

				if (isCallbackPath) {
					const nextPath =
						consumeDashboardPostAuthRedirect(globalThis.sessionStorage) ?? "/";
					globalThis.history.replaceState({}, "", nextPath);
					setCurrentPathname(
						new URL(nextPath, globalThis.location.origin).pathname,
					);
				}
			})
			.catch((error: unknown) => {
				if (cancelled) {
					return;
				}
				const nextError = toDashboardErrorPayload(error);
				setAuthStatus("error");
				setAuthAuthorizationHeader(null);
				setAuthDisplayName(null);
				setAuthSubject(null);
				setAuthMessage(`${nextError.code}: ${nextError.message}`);
			});

		return () => {
			cancelled = true;
		};
	}, [authClient, hasDevBearerFallback, isCallbackPath]);

	useEffect(() => {
		if (!selectedProfile) {
			setProfileDraftName("");
			setRuleDrafts({});
			return;
		}
		setProfileDraftName(selectedProfile.name);
		setProfileDraftEnabled(selectedProfile.enabled);
		setProfileDraftDirection(selectedProfile.defaultDirection);
		setProfileDraftConflictPolicy(selectedProfile.conflictPolicy);
		setRuleDrafts(
			Object.fromEntries(
				selectedProfile.rules.map((rule) => [
					rule.id,
					{
						ruleOrder: rule.ruleOrder,
						action: rule.action,
						matcherType: rule.matcherType,
						matcherValue: rule.matcherValue,
					},
				]),
			),
		);
	}, [selectedProfile]);

	return (
		<AmagiAppShell
			activeRouteId={activeDashboardRoute}
			className={`dashboard-density-${density}`}
			onNavigate={(routeId) =>
				void navigate({ to: routeIdToPath(routeId as DashboardRouteId) })
			}
			routes={dashboardShellRoutes}
			subtitle="Dashboard SPA shell with route-ready bookmark, sync, transfer, and settings surfaces."
			title="Dashboard"
			toolbar={
				<>
					<Button
						onClick={() =>
							setDensity((current) =>
								current === "comfortable" ? "compact" : "comfortable",
							)
						}
						type="button"
						variant="ghost"
					>
						{density}
					</Button>
					<Badge
						variant={authStatus === "authenticated" ? "default" : "secondary"}
					>
						{authStatus}
					</Badge>
					<Badge variant={canCallDashboardApi ? "secondary" : "outline"}>
						{canCallDashboardApi ? "API ready" : "API locked"}
					</Badge>
				</>
			}
			variant="wide"
		>
			{activeDashboardRoute === "libraries" ? (
				<div className="dashboard-shell">
					<aside className="dashboard-sidebar">
						<section className="panel">
							<p className="eyebrow">Auth Panel</p>
							<h1>Sync Profiles</h1>
							<p className="panel-copy">
								Use the local SecurityDept token-set flow with Dex
								`amagi/amagi`. The bearer textarea remains available only as an
								advanced debugging fallback.
							</p>
							<div className="auth-status-grid">
								<div className="auth-status-row">
									<span className={`auth-chip ${authStatus}`}>
										{authStatus}
									</span>
									{authDisplayName ? <strong>{authDisplayName}</strong> : null}
								</div>
								<div className="auth-identity">
									<span>{authMessage}</span>
									{authSubject ? (
										<span className="mono">{authSubject}</span>
									) : null}
								</div>
							</div>
							<div className="field-stack">
								<Field htmlFor="dashboard-api-base-url" label="API Base URL">
									<Input
										id="dashboard-api-base-url"
										value={connectionConfig.apiBaseUrl}
										onChange={(event) =>
											setConnectionConfig((current) => ({
												...current,
												apiBaseUrl: event.currentTarget.value,
											}))
										}
									/>
								</Field>
								<Field htmlFor="dashboard-oidc-source" label="OIDC Source">
									<Input
										id="dashboard-oidc-source"
										value={connectionConfig.oidcSource}
										onChange={(event) =>
											setConnectionConfig((current) => ({
												...current,
												oidcSource: event.currentTarget.value,
											}))
										}
									/>
								</Field>
							</div>
							<div className="action-bar">
								<Button
									disabled={isLoading || authStatus === "loading"}
									onClick={() => handleLogin()}
									type="button"
								>
									Login
								</Button>
								<Button
									disabled={
										isLoading ||
										(authStatus !== "authenticated" && !canCallDashboardApi)
									}
									onClick={() => void handleLogout()}
									type="button"
									variant="outline"
								>
									Clear Auth
								</Button>
								<Button
									disabled={
										isLoading ||
										loadProfilesMutation.isPending ||
										!canCallDashboardApi
									}
									onClick={() => loadProfilesMutation.mutate()}
									type="button"
									variant="secondary"
								>
									{isLoading || loadProfilesMutation.isPending
										? "Loading..."
										: "Load Profiles"}
								</Button>
								<Button
									disabled={isLoading || !canCallDashboardApi}
									onClick={() => void handleCreateDemoLibrary()}
									type="button"
									variant="outline"
								>
									Create Demo Library
								</Button>
							</div>
							<p className="status-line">{connectionMessage}</p>
							<details className="advanced-fallback">
								<summary>Advanced Dev Fallback</summary>
								<p>
									Only use this textarea to bypass the frontend SDK while
									debugging. The default happy path should not require manual
									token copy.
								</p>
								<div className="field-stack compact">
									<Field
										htmlFor="dashboard-dev-bearer-token"
										label="Dev Bearer Token"
									>
										<Textarea
											id="dashboard-dev-bearer-token"
											rows={3}
											value={connectionConfig.devBearerToken}
											onChange={(event) =>
												setConnectionConfig((current) => ({
													...current,
													devBearerToken: event.currentTarget.value,
												}))
											}
										/>
									</Field>
								</div>
							</details>
						</section>

						<section className="panel">
							<div className="panel-header-inline">
								<p className="eyebrow">Profiles</p>
								<span>{profiles.length}</span>
							</div>
							<div className="profile-list">
								{profiles.map((profile) => (
									<Button
										className={
											profile.id === selectedProfileId
												? "profile-list-item selected"
												: "profile-list-item"
										}
										disabled={isLoading}
										key={profile.id}
										onClick={() => setSelectedProfileId(profile.id)}
										type="button"
										variant={
											profile.id === selectedProfileId ? "default" : "outline"
										}
									>
										<strong>{profile.name}</strong>
										<span>{profile.mode}</span>
										<span>
											{profile.enabled ? "enabled" : "disabled"} ·{" "}
											{profile.defaultDirection}
										</span>
									</Button>
								))}
							</div>
							<form
								className="field-stack compact"
								onSubmit={(event) => {
									event.preventDefault();
									void createProfileForm.handleSubmit();
								}}
							>
								<createProfileForm.Field name="name">
									{(field) => (
										<Field
											htmlFor="dashboard-new-profile-name"
											label="New Profile Name"
										>
											<Input
												id="dashboard-new-profile-name"
												value={field.state.value}
												onChange={(event) => {
													field.handleChange(event.currentTarget.value);
													setCreateProfileName(event.currentTarget.value);
												}}
											/>
										</Field>
									)}
								</createProfileForm.Field>
								<createProfileForm.Field name="defaultDirection">
									{(field) => (
										<Field
											htmlFor="dashboard-new-profile-direction"
											label="Default Direction"
										>
											<SelectControl
												aria-label="Default Direction"
												id="dashboard-new-profile-direction"
												value={field.state.value}
												onValueChange={(direction) => {
													const nextDirection = direction as DefaultDirection;
													field.handleChange(nextDirection);
													setCreateProfileDirection(nextDirection);
												}}
												options={DEFAULT_DIRECTIONS.map((direction) => ({
													value: direction,
													label: direction,
												}))}
											/>
										</Field>
									)}
								</createProfileForm.Field>
								<Button
									disabled={
										isLoading ||
										createProfileMutation.isPending ||
										!canCallDashboardApi
									}
									className="justify-self-start"
									type="submit"
									variant="secondary"
								>
									Create Manual Profile
								</Button>
							</form>
						</section>
					</aside>

					<main className="dashboard-main">
						<section className="panel hero-panel">
							<div>
								<p className="eyebrow">Policy Source</p>
								<h2>
									{selectedProfile
										? selectedProfile.name
										: "Select a profile to inspect rules"}
								</h2>
							</div>
							<div className="hero-meta">
								<span>Targets: {selectedProfile?.targets.length ?? 0}</span>
								<span>Rules: {selectedProfile?.rules.length ?? 0}</span>
							</div>
						</section>

						{lastError ? (
							<section className="panel error-panel">
								<p className="eyebrow">API Error</p>
								<strong>{lastError.code}</strong>
								<p>{lastError.message}</p>
								{lastError.source ? <code>{lastError.source}</code> : null}
							</section>
						) : null}

						<section className="bookmark-workspace">
							<div className="panel bookmark-toolbar">
								<div className="panel-header-inline">
									<p className="eyebrow">Bookmarks</p>
									<a href="/docs/api" rel="noreferrer" target="_blank">
										API Docs
									</a>
								</div>
								<div className="profile-editor-grid">
									<Field htmlFor="dashboard-library" label="Library">
										<SelectControl
											aria-label="Library"
											disabled={libraries.length === 0 || isLoading}
											id="dashboard-library"
											value={selectedLibraryId ?? ""}
											onValueChange={(libraryId) =>
												void handleSelectLibrary(
													libraryId === NO_LIBRARY_SELECT_VALUE
														? ""
														: libraryId,
												)
											}
											placeholder="No library selected"
											options={[
												{
													value: NO_LIBRARY_SELECT_VALUE,
													label: "No library selected",
												},
												...libraries.map((library) => ({
													value: library.id,
													label: library.name,
												})),
											]}
										/>
									</Field>
									<Button
										disabled={isLoading || !canCallDashboardApi}
										onClick={() => void handleLoadLibraries()}
										className="justify-self-start"
										type="button"
										variant="secondary"
									>
										Load Libraries
									</Button>
								</div>
							</div>
							<BookmarkManager
								layout="desktop"
								state={bookmarkState}
								tree={bookmarkTree}
								selectedNodeId={selectedBookmarkNodeId}
								errorMessage="Bookmark tree could not be loaded."
								onRefresh={() => void handleLoadLibraries()}
								onSelectNode={setSelectedBookmarkNodeId}
								onCreateNode={(input) => void handleCreateBookmarkNode(input)}
								onUpdateNode={(nodeId, input) =>
									void handleUpdateBookmarkNode(nodeId, input)
								}
								onMoveNode={(nodeId, input) =>
									void handleMoveBookmarkNode(nodeId, input)
								}
								onDeleteNode={(nodeId, recursive) =>
									void handleDeleteBookmarkNode(nodeId, recursive)
								}
								onRestoreNode={(nodeId) =>
									void handleRestoreBookmarkNode(nodeId)
								}
								onPreviewHtmlImport={(input) => handlePreviewHtmlImport(input)}
								onApplyHtmlImport={(previewId) =>
									handleApplyHtmlImport(previewId)
								}
								onExportHtml={(input) => handleExportHtml(input)}
							/>
						</section>

						{selectedProfile ? (
							<>
								<section className="panel">
									<div className="panel-header-inline">
										<p className="eyebrow">Profile Detail</p>
										<span className="mono">{selectedProfile.id}</span>
									</div>
									<div className="profile-editor-grid">
										<Field htmlFor="dashboard-profile-name" label="Name">
											<Input
												id="dashboard-profile-name"
												value={profileDraftName}
												onChange={(event) =>
													setProfileDraftName(event.currentTarget.value)
												}
											/>
										</Field>
										<Field
											htmlFor="dashboard-profile-direction"
											label="Default Direction"
										>
											<SelectControl
												aria-label="Default Direction"
												id="dashboard-profile-direction"
												value={profileDraftDirection}
												onValueChange={(direction) =>
													setProfileDraftDirection(
														direction as DefaultDirection,
													)
												}
												options={DEFAULT_DIRECTIONS.map((direction) => ({
													value: direction,
													label: direction,
												}))}
											/>
										</Field>
										<Field
											htmlFor="dashboard-profile-conflict-policy"
											label="Conflict Policy"
										>
											<SelectControl
												aria-label="Conflict Policy"
												id="dashboard-profile-conflict-policy"
												value={profileDraftConflictPolicy}
												onValueChange={(policy) =>
													setProfileDraftConflictPolicy(
														policy as ConflictPolicy,
													)
												}
												options={CONFLICT_POLICIES.map((policy) => ({
													value: policy,
													label: policy,
												}))}
											/>
										</Field>
										<label
											className="toggle-field"
											htmlFor="dashboard-profile-enabled"
										>
											<Checkbox
												id="dashboard-profile-enabled"
												checked={profileDraftEnabled}
												onCheckedChange={(checked) =>
													setProfileDraftEnabled(checked === true)
												}
											/>
											<span>Enabled</span>
										</label>
									</div>
									<div className="button-row">
										<Button
											disabled={isLoading || !canCallDashboardApi}
											onClick={() => void handleSaveProfile()}
											type="button"
											variant="secondary"
										>
											Save Profile
										</Button>
									</div>
								</section>

								<section className="panel">
									<div className="panel-header-inline">
										<p className="eyebrow">Targets</p>
										<span>{selectedProfile.targets.length}</span>
									</div>
									<table className="data-table">
										<thead>
											{targetTable.getHeaderGroups().map((headerGroup) => (
												<tr key={headerGroup.id}>
													{headerGroup.headers.map((header) => (
														<th key={header.id}>
															{header.isPlaceholder
																? null
																: flexRender(
																		header.column.columnDef.header,
																		header.getContext(),
																	)}
														</th>
													))}
												</tr>
											))}
										</thead>
										<tbody>
											{targetTable.getRowModel().rows.map((row) => (
												<tr key={row.id}>
													{row.getVisibleCells().map((cell) => (
														<td key={cell.id}>
															{flexRender(
																cell.column.columnDef.cell,
																cell.getContext(),
															)}
														</td>
													))}
												</tr>
											))}
										</tbody>
									</table>
									<div className="inline-grid six-columns">
										<Input
											aria-label="Platform"
											placeholder="platform"
											value={targetDraft.platform}
											onChange={(event) => {
												const platform = event.currentTarget.value;
												setTargetDraft((current) => ({
													...current,
													platform,
												}));
											}}
										/>
										<Input
											aria-label="Device Type"
											placeholder="deviceType"
											value={targetDraft.deviceType}
											onChange={(event) => {
												const deviceType = event.currentTarget.value;
												setTargetDraft((current) => ({
													...current,
													deviceType,
												}));
											}}
										/>
										<Input
											aria-label="Device ID"
											placeholder="deviceId"
											value={targetDraft.deviceId}
											onChange={(event) => {
												const deviceId = event.currentTarget.value;
												setTargetDraft((current) => ({
													...current,
													deviceId,
												}));
											}}
										/>
										<Input
											aria-label="Browser Family"
											placeholder="browserFamily"
											value={targetDraft.browserFamily}
											onChange={(event) => {
												const browserFamily = event.currentTarget.value;
												setTargetDraft((current) => ({
													...current,
													browserFamily,
												}));
											}}
										/>
										<Input
											aria-label="Browser Client ID"
											placeholder="browserClientId"
											value={targetDraft.browserClientId}
											onChange={(event) => {
												const browserClientId = event.currentTarget.value;
												setTargetDraft((current) => ({
													...current,
													browserClientId,
												}));
											}}
										/>
										<Button
											disabled={isLoading || !canCallDashboardApi}
											onClick={() => void handleCreateTarget()}
											type="button"
										>
											Add Target
										</Button>
									</div>
								</section>

								<section className="panel">
									<div className="panel-header-inline">
										<p className="eyebrow">Rules</p>
										<span>{selectedProfile.rules.length}</span>
									</div>
									<table className="data-table">
										<thead>
											{ruleTable.getHeaderGroups().map((headerGroup) => (
												<tr key={headerGroup.id}>
													{headerGroup.headers.map((header) => (
														<th key={header.id}>
															{header.isPlaceholder
																? null
																: flexRender(
																		header.column.columnDef.header,
																		header.getContext(),
																	)}
														</th>
													))}
												</tr>
											))}
										</thead>
										<tbody>
											{ruleTable.getRowModel().rows.map((row) => (
												<tr key={row.id}>
													{row.getVisibleCells().map((cell) => (
														<td key={cell.id}>
															{flexRender(
																cell.column.columnDef.cell,
																cell.getContext(),
															)}
														</td>
													))}
												</tr>
											))}
										</tbody>
									</table>
									<div className="inline-grid five-columns">
										<Input
											aria-label="New Rule Order"
											type="number"
											value={newRuleDraft.ruleOrder}
											onChange={(event) => {
												const ruleOrder = Number(event.currentTarget.value);
												setNewRuleDraft((current) => ({
													...current,
													ruleOrder,
												}));
											}}
										/>
										<SelectControl
											aria-label="New Rule Action"
											value={newRuleDraft.action}
											onValueChange={(value) => {
												const action = value as RuleAction;
												setNewRuleDraft((current) => ({
													...current,
													action,
												}));
											}}
											options={RULE_ACTIONS.map((action) => ({
												value: action,
												label: action,
											}))}
										/>
										<SelectControl
											aria-label="New Rule Matcher"
											value={newRuleDraft.matcherType}
											onValueChange={(value) => {
												const matcherType = value as RuleMatcherType;
												setNewRuleDraft((current) => ({
													...current,
													matcherType,
												}));
											}}
											options={RULE_MATCHER_TYPES.map((matcherType) => ({
												value: matcherType,
												label: matcherType,
											}))}
										/>
										<Input
											aria-label="New Rule Value"
											placeholder="matcherValue"
											value={newRuleDraft.matcherValue}
											onChange={(event) => {
												const matcherValue = event.currentTarget.value;
												setNewRuleDraft((current) => ({
													...current,
													matcherValue,
												}));
											}}
										/>
										<Button
											disabled={isLoading || !canCallDashboardApi}
											onClick={() => void handleCreateRule()}
											type="button"
										>
											Add Rule
										</Button>
									</div>
								</section>
							</>
						) : (
							<section className="panel empty-panel">
								<p className="eyebrow">No Selection</p>
								<p>
									Load profiles, then select one policy row to inspect targets
									and rules.
								</p>
							</section>
						)}
					</main>
				</div>
			) : (
				<DashboardRoutePanel
					authStatus={authStatus}
					canCallDashboardApi={canCallDashboardApi}
					libraryCount={libraries.length}
					profileCount={profiles.length}
					routeId={activeDashboardRoute}
					selectedProfileName={selectedProfile?.name ?? null}
				/>
			)}
		</AmagiAppShell>
	);

	async function handleLoadProfiles() {
		const validation = validateDashboardConnectionConfig(connectionConfig);
		if (!validation.isValid) {
			setConnectionMessage(validation.message);
			setLastError({
				code: "invalid_connection",
				message: validation.message,
				source: null,
			});
			return;
		}

		saveDashboardConnectionConfig(globalThis.localStorage, validation.config);
		if (!canCallDashboardApi) {
			setConnectionMessage(
				"Login is required before loading sync profiles. Use the advanced fallback only for SDK debugging.",
			);
			setLastError({
				code: "unauthenticated",
				message:
					"dashboard API calls require an authenticated token-set session or the advanced dev fallback token.",
				source: null,
			});
			return;
		}
		setIsLoading(true);
		setConnectionMessage("Loading sync profile list...");
		setLastError(null);
		try {
			const client = createDashboardApiClient({
				connection: validation.config,
				authorizationHeader: resolveAuthorizationHeader(
					authAuthorizationHeader,
					validation.config.devBearerToken,
				),
			});
			const nextProfiles = await queryClient.fetchQuery(
				dashboardSyncProfilesQueryOptions(client),
			);
			startTransition(() => {
				setSelectedProfileId(nextProfiles[0]?.id ?? null);
			});
			setConnectionMessage(`Loaded ${nextProfiles.length} sync profile(s).`);
		} catch (error) {
			handleError(error);
		} finally {
			setIsLoading(false);
		}
	}

	async function handleCreateProfile(input?: {
		defaultDirection: DefaultDirection;
		name: string;
	}) {
		await withClient(async (client) => {
			const nextProfile = await client.createSyncProfile({
				name: input?.name ?? createProfileName,
				mode: "manual",
				defaultDirection: input?.defaultDirection ?? createProfileDirection,
				conflictPolicy: "manual",
			});
			replaceProfile(nextProfile);
			setSelectedProfileId(nextProfile.id);
			setConnectionMessage(`Created profile ${nextProfile.name}.`);
		});
	}

	async function handleCreateDemoLibrary() {
		await withClient(async (client) => {
			const tree = await client.createLibrary({
				name: "Default",
				kind: "normal",
			});
			upsertLibraryCache(tree.library);
			setSelectedLibraryId(tree.library.id);
			setLibraryTreeCache(tree);
			setBookmarkState("ready");
			setSelectedBookmarkNodeId(tree.nodes[0]?.id ?? null);
			setConnectionMessage(
				`Created normal library ${tree.library.name}. Return to the extension and run Preview Manual Sync again.`,
			);
		});
	}

	async function handleLoadLibraries() {
		await withClient(async (client) => {
			setBookmarkState("loading");
			const nextLibraries = await queryClient.fetchQuery(
				dashboardLibrariesQueryOptions(client),
			);
			const nextLibraryId = selectedLibraryId ?? nextLibraries[0]?.id ?? null;
			setSelectedLibraryId(nextLibraryId);
			if (!nextLibraryId) {
				setSelectedBookmarkNodeId(null);
				setBookmarkState("empty");
				setConnectionMessage("No bookmark libraries are available.");
				return;
			}
			await refreshBookmarkTree(client, nextLibraryId);
			setConnectionMessage(
				`Loaded ${nextLibraries.length} bookmark library(s).`,
			);
		});
	}

	async function handleSelectLibrary(libraryId: string) {
		if (!libraryId) {
			setSelectedLibraryId(null);
			setSelectedBookmarkNodeId(null);
			setBookmarkState("empty");
			return;
		}
		await withClient(async (client) => {
			setBookmarkState("loading");
			setSelectedLibraryId(libraryId);
			await refreshBookmarkTree(client, libraryId);
		});
	}

	async function handleCreateBookmarkNode(input: BookmarkCreateNodeInput) {
		if (!selectedLibraryId) {
			return;
		}
		await withClient(async (client) => {
			const node = await client.createNode({
				libraryId: selectedLibraryId,
				input,
			});
			setSelectedBookmarkNodeId(node.id);
			await refreshBookmarkTree(client, selectedLibraryId);
			setConnectionMessage(`Created bookmark node ${node.title}.`);
		});
	}

	async function handleUpdateBookmarkNode(
		nodeId: string,
		input: BookmarkUpdateNodeInput,
	) {
		await withClient(async (client) => {
			const node = await client.updateNode({ nodeId, input });
			setSelectedBookmarkNodeId(node.id);
			await refreshBookmarkTree(client, node.libraryId);
			setConnectionMessage(`Updated bookmark node ${node.title}.`);
		});
	}

	async function handleMoveBookmarkNode(
		nodeId: string,
		input: BookmarkMoveNodeInput,
	) {
		await withClient(async (client) => {
			const node = await client.moveNode({ nodeId, input });
			setSelectedBookmarkNodeId(node.id);
			await refreshBookmarkTree(client, node.libraryId);
			setConnectionMessage(`Moved bookmark node ${node.title}.`);
		});
	}

	async function handleDeleteBookmarkNode(nodeId: string, recursive: boolean) {
		await withClient(async (client) => {
			const node = await client.deleteNode({
				nodeId,
				input: { recursive },
			});
			setSelectedBookmarkNodeId(node.id);
			await refreshBookmarkTree(client, node.libraryId);
			setConnectionMessage(`Deleted bookmark node ${node.title}.`);
		});
	}

	async function handleRestoreBookmarkNode(nodeId: string) {
		await withClient(async (client) => {
			const node = await client.restoreNode(nodeId);
			setSelectedBookmarkNodeId(node.id);
			await refreshBookmarkTree(client, node.libraryId);
			setConnectionMessage(`Restored bookmark node ${node.title}.`);
		});
	}

	async function handlePreviewHtmlImport(input: HtmlImportPreviewInput) {
		if (!selectedLibraryId) {
			throw new Error("Select a library before importing HTML.");
		}
		return withClientValue(async (client) => {
			const preview = await client.previewHtmlImport({
				libraryId: selectedLibraryId,
				input,
			});
			setConnectionMessage("HTML import preview is ready.");
			return preview;
		});
	}

	async function handleApplyHtmlImport(previewId: string) {
		if (!selectedLibraryId) {
			throw new Error("Select a library before applying an HTML import.");
		}
		return withClientValue(async (client) => {
			const nextApplied = await client.applyHtmlImport({
				libraryId: selectedLibraryId,
				input: { previewId, confirm: true },
			});
			setLibraryTreeCache(nextApplied);
			upsertLibraryCache(nextApplied.library);
			setSelectedBookmarkNodeId(nextApplied.nodes[0]?.id ?? null);
			setBookmarkState(nextApplied.nodes.length === 0 ? "empty" : "ready");
			setConnectionMessage("HTML import applied.");
			return nextApplied;
		});
	}

	async function handleExportHtml(input: HtmlExportInput) {
		if (!selectedLibraryId) {
			throw new Error("Select a library before exporting HTML.");
		}
		return withClientValue(async (client) => {
			const exported = await client.exportHtml({
				libraryId: selectedLibraryId,
				input,
			});
			setConnectionMessage("HTML export is ready.");
			return exported;
		});
	}

	async function refreshBookmarkTree(
		client: ReturnType<typeof createDashboardApiClient>,
		libraryId: string,
	) {
		const tree = await queryClient.fetchQuery(
			dashboardLibraryTreeQueryOptions(client, libraryId),
		);
		upsertLibraryCache(tree.library);
		setSelectedLibraryId(tree.library.id);
		setSelectedBookmarkNodeId(
			(current) => current ?? tree.nodes[0]?.id ?? null,
		);
		setBookmarkState(tree.nodes.length === 0 ? "empty" : "ready");
	}

	function upsertLibraryCache(nextLibrary: LibraryView) {
		queryClient.setQueryData<LibraryView[]>(
			dashboardQueryKeys.libraries,
			(current = []) => upsertLibrary(current, nextLibrary),
		);
	}

	function setLibraryTreeCache(tree: LibraryTreeView) {
		queryClient.setQueryData(
			dashboardQueryKeys.libraryTree(tree.library.id),
			tree,
		);
	}

	async function handleSaveProfile() {
		if (!selectedProfile) {
			return;
		}
		await withClient(async (client) => {
			const nextProfile = await client.updateSyncProfile({
				profileId: selectedProfile.id,
				input: {
					name: profileDraftName,
					enabled: profileDraftEnabled,
					defaultDirection: profileDraftDirection,
					conflictPolicy: profileDraftConflictPolicy,
				},
			});
			replaceProfile(nextProfile);
			setConnectionMessage(`Saved profile ${nextProfile.name}.`);
		});
	}

	async function handleCreateTarget() {
		if (!selectedProfile) {
			return;
		}
		await withClient(async (client) => {
			const nextProfile = await client.createSyncProfileTarget({
				profileId: selectedProfile.id,
				input: targetDraft,
			});
			replaceProfile(nextProfile);
			setTargetDraft(defaultTargetDraft);
			setConnectionMessage(`Added target selector to ${nextProfile.name}.`);
		});
	}

	async function handleDeleteTarget(targetId: string) {
		if (!selectedProfile) {
			return;
		}
		await withClient(async (client) => {
			const nextProfile = await client.deleteSyncProfileTarget({
				profileId: selectedProfile.id,
				targetId,
			});
			replaceProfile(nextProfile);
			setConnectionMessage(`Removed target selector from ${nextProfile.name}.`);
		});
	}

	async function handleCreateRule() {
		if (!selectedProfile) {
			return;
		}
		await withClient(async (client) => {
			const nextProfile = await client.createSyncProfileRule({
				profileId: selectedProfile.id,
				input: newRuleDraft,
			});
			replaceProfile(nextProfile);
			setNewRuleDraft({
				ruleOrder: newRuleDraft.ruleOrder + 10,
				action: newRuleDraft.action,
				matcherType: newRuleDraft.matcherType,
				matcherValue: "",
			});
			setConnectionMessage(`Added rule to ${nextProfile.name}.`);
		});
	}

	async function handleSaveRule(ruleId: string) {
		if (!selectedProfile) {
			return;
		}
		const ruleDraft = ruleDrafts[ruleId];
		if (!ruleDraft) {
			return;
		}
		await withClient(async (client) => {
			const nextProfile = await client.updateSyncProfileRule({
				profileId: selectedProfile.id,
				ruleId,
				input: ruleDraft,
			});
			replaceProfile(nextProfile);
			setConnectionMessage(`Updated rule ${ruleId.slice(0, 8)}.`);
		});
	}

	async function handleDeleteRule(ruleId: string) {
		if (!selectedProfile) {
			return;
		}
		await withClient(async (client) => {
			const nextProfile = await client.deleteSyncProfileRule({
				profileId: selectedProfile.id,
				ruleId,
			});
			replaceProfile(nextProfile);
			setConnectionMessage(`Removed rule ${ruleId.slice(0, 8)}.`);
		});
	}

	function replaceProfile(nextProfile: SyncProfileDetailView) {
		startTransition(() => {
			queryClient.setQueryData<SyncProfileDetailView[]>(
				dashboardQueryKeys.syncProfiles,
				(current = []) => {
					const existingIndex = current.findIndex(
						(profile) => profile.id === nextProfile.id,
					);
					if (existingIndex === -1) {
						return [...current, nextProfile];
					}
					const nextProfiles = [...current];
					nextProfiles[existingIndex] = nextProfile;
					return nextProfiles;
				},
			);
		});
	}

	async function withClient(
		action: (
			client: ReturnType<typeof createDashboardApiClient>,
		) => Promise<void>,
	) {
		const validation = validateDashboardConnectionConfig(connectionConfig);
		if (!validation.isValid) {
			setConnectionMessage(validation.message);
			setLastError({
				code: "invalid_connection",
				message: validation.message,
				source: null,
			});
			return;
		}
		const authorizationHeader = resolveAuthorizationHeader(
			authAuthorizationHeader,
			validation.config.devBearerToken,
		);
		if (!authorizationHeader) {
			setConnectionMessage("Login is required before calling Dashboard APIs.");
			setLastError({
				code: "unauthenticated",
				message:
					"dashboard API calls require an authenticated token-set session or the advanced dev fallback token.",
				source: null,
			});
			return;
		}
		setIsLoading(true);
		setLastError(null);
		try {
			saveDashboardConnectionConfig(globalThis.localStorage, validation.config);
			await action(
				createDashboardApiClient({
					connection: validation.config,
					authorizationHeader,
				}),
			);
		} catch (error) {
			handleError(error);
		} finally {
			setIsLoading(false);
		}
	}

	async function withClientValue<T>(
		action: (client: ReturnType<typeof createDashboardApiClient>) => Promise<T>,
	): Promise<T> {
		const validation = validateDashboardConnectionConfig(connectionConfig);
		if (!validation.isValid) {
			const error = {
				code: "invalid_connection",
				message: validation.message,
				source: null,
			};
			setConnectionMessage(validation.message);
			setLastError(error);
			throw new Error(`${error.code}: ${error.message}`);
		}
		const authorizationHeader = resolveAuthorizationHeader(
			authAuthorizationHeader,
			validation.config.devBearerToken,
		);
		if (!authorizationHeader) {
			const error = {
				code: "unauthenticated",
				message:
					"dashboard API calls require an authenticated token-set session or the advanced dev fallback token.",
				source: null,
			};
			setConnectionMessage("Login is required before calling Dashboard APIs.");
			setLastError(error);
			throw new Error(`${error.code}: ${error.message}`);
		}
		setIsLoading(true);
		setLastError(null);
		try {
			saveDashboardConnectionConfig(globalThis.localStorage, validation.config);
			return await action(
				createDashboardApiClient({
					connection: validation.config,
					authorizationHeader,
				}),
			);
		} catch (error) {
			handleError(error);
			throw error;
		} finally {
			setIsLoading(false);
		}
	}

	function handleError(error: unknown) {
		const nextError = toDashboardErrorPayload(error);
		setLastError(nextError);
		setConnectionMessage(`${nextError.code}: ${nextError.message}`);
		setBookmarkState("error");
	}

	function handleLogin() {
		const validation = validateDashboardConnectionConfig(connectionConfig);
		if (!validation.isValid) {
			setConnectionMessage(validation.message);
			setLastError({
				code: "invalid_connection",
				message: validation.message,
				source: null,
			});
			return;
		}

		saveDashboardConnectionConfig(globalThis.localStorage, validation.config);
		saveDashboardPostAuthRedirect(globalThis.sessionStorage, "/");
		authClient.login({
			postAuthRedirectUri: new URL(
				authClient.paths.callbackPath,
				globalThis.location.origin,
			).toString(),
		});
	}

	async function handleLogout() {
		await authClient.logout();
		setAuthStatus("unauthenticated");
		setAuthAuthorizationHeader(null);
		setAuthDisplayName(null);
		setAuthSubject(null);
		setAuthMessage(
			hasDevBearerFallback
				? "Local token-set auth was cleared. Advanced dev bearer fallback remains configured."
				: "Local token-set auth was cleared.",
		);
		queryClient.setQueryData<SyncProfileDetailView[]>(
			dashboardQueryKeys.syncProfiles,
			[],
		);
		setSelectedProfileId(null);
		setConnectionMessage("Auth state cleared.");
		setLastError(null);
	}
}

function createDashboardAuthClient(config: {
	apiBaseUrl: string;
	oidcSource: string;
}) {
	return createAmagiAuthClient({
		baseUrl: config.apiBaseUrl,
		oidcSource: config.oidcSource,
		host: AmagiAuthHost.Dashboard,
	});
}

function upsertLibrary(
	libraries: LibraryView[],
	nextLibrary: LibraryView,
): LibraryView[] {
	const existingIndex = libraries.findIndex(
		(library) => library.id === nextLibrary.id,
	);
	if (existingIndex === -1) {
		return [...libraries, nextLibrary];
	}
	const nextLibraries = [...libraries];
	nextLibraries[existingIndex] = nextLibrary;
	return nextLibraries;
}

function resolveAuthorizationHeader(
	authAuthorizationHeader: string | null,
	devBearerToken: string,
) {
	if (authAuthorizationHeader) {
		return authAuthorizationHeader;
	}

	const trimmedToken = devBearerToken.trim();
	return trimmedToken ? `Bearer ${trimmedToken}` : null;
}

function readPrincipalDisplayName(
	snapshot: {
		metadata?: { principal?: { displayName?: unknown } };
	} | null,
) {
	return typeof snapshot?.metadata?.principal?.displayName === "string"
		? snapshot.metadata.principal.displayName
		: null;
}

function readPrincipalSubject(
	snapshot: {
		metadata?: { principal?: { subject?: unknown } };
	} | null,
) {
	return typeof snapshot?.metadata?.principal?.subject === "string"
		? snapshot.metadata.principal.subject
		: null;
}

function saveDashboardPostAuthRedirect(
	storage: Pick<Storage, "setItem">,
	path: string,
) {
	storage.setItem(DASHBOARD_POST_AUTH_REDIRECT_STORAGE_KEY, path);
}

function consumeDashboardPostAuthRedirect(
	storage: Pick<Storage, "getItem" | "removeItem">,
) {
	const path = storage.getItem(DASHBOARD_POST_AUTH_REDIRECT_STORAGE_KEY);
	if (path) {
		storage.removeItem(DASHBOARD_POST_AUTH_REDIRECT_STORAGE_KEY);
	}
	return path;
}

function toDashboardErrorPayload(error: unknown): DashboardApiErrorPayload {
	if (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		typeof error.code === "string" &&
		"message" in error &&
		typeof error.message === "string"
	) {
		return {
			code: error.code,
			message: error.message,
			source:
				"source" in error && typeof error.source === "string"
					? error.source
					: null,
		};
	}
	return {
		code: "unknown_error",
		message: error instanceof Error ? error.message : String(error),
		source: null,
	};
}
