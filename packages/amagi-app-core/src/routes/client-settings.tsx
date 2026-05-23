import {
	Accordion,
	AccordionContent,
	AccordionItem,
	AccordionTrigger,
} from "@ethaxon/amagi-app-core/components/ui/accordion";
import { Badge } from "@ethaxon/amagi-app-core/components/ui/badge";
import { Button } from "@ethaxon/amagi-app-core/components/ui/button";
import { Checkbox } from "@ethaxon/amagi-app-core/components/ui/checkbox";
import {
	Field,
	FieldContent,
	FieldDescription,
	FieldLabel,
	FieldSet,
} from "@ethaxon/amagi-app-core/components/ui/field";
import { Input } from "@ethaxon/amagi-app-core/components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@ethaxon/amagi-app-core/components/ui/select";
import { Separator } from "@ethaxon/amagi-app-core/components/ui/separator";
import {
	connectionStatusLabel,
	connectionStatusTone,
	hasUsableAuthorizationHeader,
} from "@ethaxon/amagi-app-core/infra/app";
import {
	useAppCoreAuthService,
	useAppCoreAuthSessions,
	useAppCoreSelectedAuthSession,
} from "@ethaxon/amagi-app-core/infra/auth";
import {
	type EndpointsSnapshot,
	useAppCoreEndpointSnapshot,
	useAppCoreEndpointsService,
} from "@ethaxon/amagi-app-core/infra/endpoints";
import {
	useAppCoreSettings,
	useAppCoreSettingsService,
} from "@ethaxon/amagi-app-core/infra/settings";
import { useForm } from "@tanstack/react-form";
import { createFileRoute } from "@tanstack/react-router";
import {
	LogIn,
	LogOut,
	RotateCcw,
	Save,
	ShieldCheck,
	Trash2,
	TriangleAlert,
	Wifi,
} from "lucide-react";
import { useEffect, useState } from "react";
import { firstValueFrom, take } from "rxjs";
import {
	AuthSourceSessionStatus,
	type AuthSourceSessionView,
	ClientLogLevel,
	type ClientSettingsV1,
	ConnectionStatus,
} from "../infra/auth/client-meta";

const logLevelOptions = [
	ClientLogLevel.Error,
	ClientLogLevel.Warn,
	ClientLogLevel.Info,
	ClientLogLevel.Debug,
	ClientLogLevel.Trace,
] as const;

type ClientSettingsFormValues = {
	apiBaseUrl: string;
	enabledAuthSources: string[];
	selectedAuthSource: string | null;
	logLevel: ClientLogLevel;
};

function valuesFromSettings(
	settings: ClientSettingsV1,
): ClientSettingsFormValues {
	return {
		apiBaseUrl: settings.apiBaseUrl,
		enabledAuthSources: [...settings.enabledAuthSources],
		selectedAuthSource: settings.selectedAuthSource,
		logLevel: settings.logLevel,
	};
}

function useClientSettingsForm(opts: {
	defaultValues: ClientSettingsFormValues;
	onSubmit: (value: ClientSettingsFormValues) => Promise<void>;
}) {
	return useForm({
		defaultValues: opts.defaultValues,
		onSubmit: async ({ value }) => opts.onSubmit(value),
	});
}

type ClientSettingsForm = ReturnType<typeof useClientSettingsForm>;

function createDraftEndpointSnapshot(apiBaseUrl: string): EndpointsSnapshot {
	return {
		apiBaseUrl: apiBaseUrl.trim(),
		meta: null,
		connectionStatus: ConnectionStatus.Unknown,
		connectionMessage: null,
	};
}

function copyEndpointSnapshot(snapshot: EndpointsSnapshot): EndpointsSnapshot {
	return {
		apiBaseUrl: snapshot.apiBaseUrl,
		meta: snapshot.meta,
		connectionStatus: snapshot.connectionStatus,
		connectionMessage: snapshot.connectionMessage,
	};
}

function isEndpointSnapshotAvailable(snapshot: EndpointsSnapshot): boolean {
	return (
		snapshot.connectionStatus === ConnectionStatus.Reachable &&
		snapshot.meta !== null
	);
}

export const Route = createFileRoute("/client-settings")({
	component: ClientSettingsRouteComponent,
});

export function ClientSettingsRouteComponent() {
	const authService = useAppCoreAuthService();
	const sessions = useAppCoreAuthSessions();
	const endpointsService = useAppCoreEndpointsService();
	const settingsService = useAppCoreSettingsService();
	const settings = useAppCoreSettings();
	const endpointSnapshot = useAppCoreEndpointSnapshot();
	const metaReachable =
		endpointSnapshot.connectionStatus === ConnectionStatus.Reachable;
	const metaSources = (endpointSnapshot.meta?.oidcSources ?? []).map(
		(entry) => ({
			source: entry.source,
			displayName: entry.displayName,
		}),
	);
	const staleSources =
		metaReachable && endpointSnapshot.meta !== null
			? settings.enabledAuthSources.filter(
					(source) =>
						!endpointSnapshot.meta?.oidcSources.some(
							(entry) => entry.source === source,
						),
				)
			: [];
	const selectedSession = useAppCoreSelectedAuthSession();

	const [saveError, setSaveError] = useState<string | null>(null);
	const [isCheckingConnection, setIsCheckingConnection] = useState(false);
	const [draftEndpointSnapshot, setDraftEndpointSnapshot] =
		useState<EndpointsSnapshot>(() => copyEndpointSnapshot(endpointSnapshot));

	useEffect(() => {
		const subscription = settingsService.persistenceFailures$.subscribe(
			({ error }) => {
				setSaveError(error instanceof Error ? error.message : String(error));
			},
		);

		return () => {
			subscription.unsubscribe();
		};
	}, [settingsService]);

	async function checkDraftConnection(
		apiBaseUrl: string,
	): Promise<EndpointsSnapshot> {
		setIsCheckingConnection(true);
		try {
			const probedSnapshot = await endpointsService.probeServerMeta(apiBaseUrl);
			setDraftEndpointSnapshot(probedSnapshot);
			if (probedSnapshot.apiBaseUrl === settings.apiBaseUrl.trim()) {
				endpointsService.applyProbedServerMeta(probedSnapshot);
			}
			return probedSnapshot;
		} finally {
			setIsCheckingConnection(false);
		}
	}

	const form = useClientSettingsForm({
		defaultValues: valuesFromSettings(settings),
		onSubmit: async (value) => {
			setSaveError(null);
			try {
				const draftApiBaseUrl = value.apiBaseUrl.trim();
				const probedSnapshot = await checkDraftConnection(draftApiBaseUrl);
				if (!isEndpointSnapshotAvailable(probedSnapshot)) {
					setSaveError(
						probedSnapshot.connectionMessage ??
							"Server metadata must be available before saving settings.",
					);
					return;
				}

				const enabled = value.enabledAuthSources;
				const selected =
					value.selectedAuthSource && enabled.includes(value.selectedAuthSource)
						? value.selectedAuthSource
						: (enabled[0] ?? null);
				const nextSettings: ClientSettingsV1 = {
					...settings,
					apiBaseUrl: draftApiBaseUrl,
					enabledAuthSources: enabled,
					selectedAuthSource: selected,
					logLevel: value.logLevel,
				};
				await settingsService.replaceSettings(nextSettings);
				endpointsService.applyProbedServerMeta(probedSnapshot);
				form.reset(
					valuesFromSettings(
						await firstValueFrom(settingsService.settings$.pipe(take(1))),
					),
				);
			} catch (error) {
				setSaveError(error instanceof Error ? error.message : String(error));
				throw error;
			}
		},
	});

	useEffect(() => {
		if (form.state.isDirty) {
			return;
		}
		form.reset(valuesFromSettings(settings));
	}, [settings, form]);

	useEffect(() => {
		if (form.state.isDirty) {
			return;
		}
		setDraftEndpointSnapshot(copyEndpointSnapshot(endpointSnapshot));
		setSaveError(null);
	}, [endpointSnapshot, form.state.isDirty]);

	useEffect(() => {
		const draftApiBaseUrl = form.state.values.apiBaseUrl.trim();
		setDraftEndpointSnapshot((current) =>
			current.apiBaseUrl === draftApiBaseUrl
				? current
				: createDraftEndpointSnapshot(draftApiBaseUrl),
		);
	}, [form.state.values.apiBaseUrl]);

	return (
		<form
			className="space-y-6"
			onSubmit={(event) => {
				event.preventDefault();
				event.stopPropagation();
				void form.handleSubmit();
			}}
		>
			<header className="space-y-2">
				<p className="font-medium text-[0.72rem] tracking-[0.24em] text-primary uppercase">
					Client Settings
				</p>
				<h1 className="font-heading text-2xl tracking-tight sm:text-3xl">
					Configure the local client
				</h1>
				<p className="max-w-2xl text-muted-foreground text-sm">
					Hosts persist values and bind adapters. This shared page is the only
					place that edits API endpoint, enabled auth sources, the current
					session, and developer flags.
				</p>
			</header>
			<Accordion className="space-y-4" defaultValue={["basic"]} type="multiple">
				<AccordionItem
					className="rounded-xl border border-border/70 bg-card px-4"
					value="basic"
				>
					<AccordionTrigger className="text-base font-semibold">
						<div className="space-y-1 pr-4">
							<span className="block text-base font-semibold text-foreground">
								Basic configuration
							</span>
							<span className="block font-normal text-muted-foreground text-xs">
								{summarizeBasic(
									settings,
									endpointSnapshot.connectionStatus,
									metaReachable,
								)}
							</span>
						</div>
					</AccordionTrigger>
					<AccordionContent className="space-y-6 pt-2">
						<ServerApiSettingsSection
							connectionMessage={draftEndpointSnapshot.connectionMessage}
							connectionStatus={draftEndpointSnapshot.connectionStatus}
							form={form}
							onCheckConnection={() => {
								setSaveError(null);
								void checkDraftConnection(form.state.values.apiBaseUrl);
							}}
							onResetDraft={() => {
								setSaveError(null);
								form.reset(valuesFromSettings(settings));
								setDraftEndpointSnapshot(
									copyEndpointSnapshot(endpointSnapshot),
								);
							}}
							saveError={saveError}
							isCheckingConnection={isCheckingConnection}
						/>
						<Separator />
						<SessionManagementSection
							form={form}
							metaReachable={metaReachable}
							onLogin={(source) => {
								void authService.login(source);
							}}
							onLogout={(source) => {
								void authService.logout(source);
							}}
							onSelectSource={(source) => {
								form.setFieldValue("selectedAuthSource", source);
								void settingsService.selectAuthSource(source);
							}}
							enabledAuthSources={settings.enabledAuthSources}
							selectedSession={selectedSession}
							authSessions={sessions}
						/>
						<Separator />
						<AuthSourceManagementSection
							form={form}
							metaReachable={metaReachable}
							sources={metaSources}
							staleSources={staleSources}
						/>
					</AccordionContent>
				</AccordionItem>
				<AccordionItem
					className="rounded-xl border border-border/70 bg-card px-4"
					value="advanced"
				>
					<AccordionTrigger className="text-base font-semibold">
						<div className="space-y-1 pr-4">
							<span className="block text-base font-semibold text-foreground">
								Advanced settings
							</span>
							<span className="block font-normal text-muted-foreground text-xs">
								Developer-only flags. Current log level: {settings.logLevel}.
							</span>
						</div>
					</AccordionTrigger>
					<AccordionContent className="space-y-4 pt-2">
						<AdvancedDeveloperSettingsPanel form={form} />
					</AccordionContent>
				</AccordionItem>
			</Accordion>
		</form>
	);
}

function summarizeBasic(
	settings: ClientSettingsV1,
	connectionStatus: ConnectionStatus,
	metaReachable: boolean,
): string {
	const url = settings.apiBaseUrl.trim() || "Not configured";
	const sourceCount = settings.enabledAuthSources.length;
	const status = metaReachable
		? "server reachable"
		: connectionStatusLabel(connectionStatus).toLowerCase();
	return `${url} - ${sourceCount} enabled source${sourceCount === 1 ? "" : "s"} - ${status}`;
}

function ServerApiSettingsSection({
	connectionMessage,
	connectionStatus,
	form,
	onCheckConnection,
	onResetDraft,
	saveError,
	isCheckingConnection,
}: {
	connectionMessage: string | null;
	connectionStatus: ConnectionStatus;
	form: ClientSettingsForm;
	onCheckConnection: () => void;
	onResetDraft: () => void;
	saveError: string | null;
	isCheckingConnection: boolean;
}) {
	return (
		<section className="space-y-4" data-section="server-api">
			<div className="space-y-1">
				<h3 className="font-semibold text-foreground text-sm">
					Server API settings
				</h3>
				<p className="text-muted-foreground text-xs">
					Check validates the current draft endpoint locally. Save reruns the
					probe and only commits when server metadata is available.
				</p>
			</div>
			<div className="flex flex-wrap items-center gap-2">
				<Badge variant={connectionStatusTone(connectionStatus)}>
					{connectionStatusLabel(connectionStatus)}
				</Badge>
			</div>
			<p className="rounded-xl border border-border/60 bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
				{connectionMessage ?? "No connection probe has completed yet."}
			</p>
			<FieldSet>
				<form.Field
					name="apiBaseUrl"
					validators={{
						onChange: ({ value }) =>
							value.trim().length === 0
								? "API base URL is required"
								: undefined,
					}}
				>
					{(field) => (
						<Field>
							<FieldLabel htmlFor="client-settings-api-base-url">
								API base URL
							</FieldLabel>
							<FieldContent>
								<Input
									id="client-settings-api-base-url"
									name={field.name}
									onBlur={field.handleBlur}
									onChange={(event) => field.handleChange(event.target.value)}
									placeholder="http://127.0.0.1:7800"
									value={field.state.value}
								/>
								<FieldDescription>
									Local development accepts `http://localhost` and
									`http://127.0.0.1`; non-local endpoints must use HTTPS.
								</FieldDescription>
								{field.state.meta.errors.length > 0 ? (
									<p className="text-destructive text-xs">
										{field.state.meta.errors.join(", ")}
									</p>
								) : null}
							</FieldContent>
						</Field>
					)}
				</form.Field>
			</FieldSet>
			{saveError ? (
				<p
					className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-2 text-destructive text-xs"
					data-section="server-api-error"
				>
					{saveError}
				</p>
			) : null}
			<form.Subscribe
				selector={(state) => ({
					canSubmit: state.canSubmit,
					isSubmitting: state.isSubmitting,
					isDirty: state.isDirty,
				})}
			>
				{({ canSubmit, isSubmitting, isDirty }) => (
					<div className="flex flex-wrap gap-3">
						<Button
							disabled={
								!canSubmit || !isDirty || isSubmitting || isCheckingConnection
							}
							type="submit"
						>
							<Save className="size-4" />
							{isSubmitting ? "Saving..." : "Save settings"}
						</Button>
						<Button
							disabled={!isDirty || isSubmitting}
							onClick={onResetDraft}
							type="button"
							variant="outline"
						>
							<RotateCcw className="size-4" />
							Reset draft
						</Button>
						<Button
							disabled={isSubmitting || isCheckingConnection}
							onClick={onCheckConnection}
							type="button"
							variant="secondary"
						>
							<Wifi className="size-4" />
							{isCheckingConnection ? "Checking..." : "Check connection"}
						</Button>
					</div>
				)}
			</form.Subscribe>
		</section>
	);
}

function SessionManagementSection({
	enabledAuthSources,
	form,
	metaReachable,
	onLogin,
	onLogout,
	onSelectSource,
	selectedSession,
	authSessions,
}: {
	enabledAuthSources: string[];
	form: ClientSettingsForm;
	metaReachable: boolean;
	onLogin: (source: string) => void;
	onLogout: (source: string) => void;
	onSelectSource: (source: string) => void;
	selectedSession: AuthSourceSessionView | null;
	authSessions: Record<string, AuthSourceSessionView>;
}) {
	const sessions = enabledAuthSources.map((source) => {
		const session = authSessions[source];
		return {
			source,
			displayName: session?.displayName ?? source,
			status: session?.status ?? AuthSourceSessionStatus.Unknown,
			message: session?.message ?? null,
			isAuthenticated:
				session?.status === AuthSourceSessionStatus.Authenticated &&
				hasUsableAuthorizationHeader(session?.authorizationHeader),
		};
	});

	return (
		<section className="space-y-3" data-section="session-management">
			<div className="space-y-1">
				<h3 className="font-semibold text-foreground text-sm">
					Session management
				</h3>
				<p className="text-muted-foreground text-xs">
					{metaReachable
						? "Switch the active session, sign in, or log out per source."
						: "Check the server connection to enable session controls."}
				</p>
			</div>
			<div className="rounded-xl border border-border/70 bg-muted/30 px-4 py-3 text-sm">
				<p className="font-medium">Current session</p>
				<p className="mt-1 text-muted-foreground">
					{selectedSession?.status === AuthSourceSessionStatus.Authenticated
						? `${selectedSession.displayName} (${selectedSession.source})${
								selectedSession.subject
									? ` - subject ${selectedSession.subject}`
									: ""
							}`
						: "No current selected session."}
				</p>
				{selectedSession?.message ? (
					<p className="mt-1 text-muted-foreground text-xs">
						{selectedSession.message}
					</p>
				) : null}
			</div>
			<form.Subscribe selector={(state) => state.values.selectedAuthSource}>
				{(selectedSource) => (
					<fieldset
						aria-label="Session switcher"
						className="space-y-2"
						disabled={!metaReachable}
					>
						{sessions.length === 0 ? (
							<p className="rounded-xl border border-dashed border-border/70 px-4 py-3 text-sm text-muted-foreground">
								No source is enabled yet. Open Auth source management below to
								enable one.
							</p>
						) : (
							sessions.map((row) => (
								<div
									className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 px-3 py-2 text-sm"
									key={row.source}
								>
									<div className="min-w-0">
										<p className="truncate font-medium">
											{row.displayName}{" "}
											{row.source === selectedSource ? (
												<Badge variant="default">Selected</Badge>
											) : null}
										</p>
										<p className="truncate text-muted-foreground text-xs">
											{row.isAuthenticated ? "Signed in" : "Signed out"}
											{row.message ? ` - ${row.message}` : ""}
										</p>
									</div>
									<div className="flex flex-wrap items-center gap-2">
										{row.isAuthenticated ? (
											<>
												<Button
													disabled={
														!metaReachable || row.source === selectedSource
													}
													onClick={() => onSelectSource(row.source)}
													size="sm"
													type="button"
													variant="secondary"
												>
													<ShieldCheck className="size-4" />
													Use this session
												</Button>
												<Button
													disabled={!metaReachable}
													onClick={() => onLogout(row.source)}
													size="sm"
													type="button"
													variant="ghost"
												>
													<LogOut className="size-4" />
													Logout
												</Button>
											</>
										) : (
											<Button
												disabled={!metaReachable}
												onClick={() => onLogin(row.source)}
												size="sm"
												type="button"
												variant="outline"
											>
												<LogIn className="size-4" />
												Login
											</Button>
										)}
									</div>
								</div>
							))
						)}
					</fieldset>
				)}
			</form.Subscribe>
		</section>
	);
}

function AuthSourceManagementSection({
	form,
	metaReachable,
	sources,
	staleSources,
}: {
	form: ClientSettingsForm;
	metaReachable: boolean;
	sources: { source: string; displayName: string }[];
	staleSources: string[];
}) {
	return (
		<section className="space-y-3" data-section="auth-source-management">
			<div className="space-y-1">
				<h3 className="font-semibold text-foreground text-sm">
					Auth source management
				</h3>
				<p className="text-muted-foreground text-xs">
					{metaReachable
						? "Enable the sources returned by the server. At least one must remain enabled. Disabling a source clears its local token-set state on next save."
						: "Check the server connection to manage auth sources."}
				</p>
			</div>
			{staleSources.length > 0 ? (
				<form.Field name="enabledAuthSources">
					{(field) => (
						<div
							className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/5 px-4 py-3 text-xs"
							data-section="stale-auth-sources"
						>
							<div className="flex items-start gap-2">
								<TriangleAlert
									aria-hidden
									className="mt-0.5 size-4 shrink-0 text-amber-600"
								/>
								<div className="space-y-1">
									<p className="font-medium text-foreground">
										Stale enabled sources
									</p>
									<p className="text-muted-foreground">
										These sources are still enabled locally but were removed
										from the server. Save settings after cleanup.
									</p>
								</div>
							</div>
							<ul className="space-y-1">
								{staleSources.map((source) => (
									<li
										className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-background/60 px-3 py-1.5"
										key={source}
									>
										<span className="truncate font-mono text-foreground">
											{source}
										</span>
										<Button
											onClick={() => {
												field.handleChange(
													field.state.value.filter((entry) => entry !== source),
												);
											}}
											size="sm"
											type="button"
											variant="ghost"
										>
											<Trash2 className="size-4" />
											Remove
										</Button>
									</li>
								))}
							</ul>
						</div>
					)}
				</form.Field>
			) : null}
			<form.Field
				name="enabledAuthSources"
				validators={{
					onChange: ({ value }) =>
						value.length === 0
							? "At least one auth source must be enabled"
							: undefined,
				}}
			>
				{(field) => (
					<fieldset
						aria-label="Enabled auth sources"
						className="space-y-2"
						disabled={!metaReachable}
					>
						{sources.length === 0 ? (
							<p className="rounded-xl border border-dashed border-border/70 px-4 py-3 text-sm text-muted-foreground">
								No auth source has been returned by the server yet. Save
								settings and check the connection to load source metadata.
							</p>
						) : (
							sources.map((source) => {
								const enabled = field.state.value.includes(source.source);
								return (
									<Field
										className="rounded-xl border border-border/60 px-3 py-2"
										key={source.source}
										orientation="horizontal"
									>
										<Checkbox
											aria-label={`Enable ${source.displayName}`}
											checked={enabled}
											disabled={!metaReachable}
											id={`auth-source-enabled-${source.source}`}
											onCheckedChange={(checked) => {
												if (checked === true) {
													if (!enabled) {
														field.handleChange([
															...field.state.value,
															source.source,
														]);
													}
												} else {
													const next = field.state.value.filter(
														(entry) => entry !== source.source,
													);
													field.handleChange(next);
													const selected = form.state.values.selectedAuthSource;
													if (selected && !next.includes(selected)) {
														form.setFieldValue(
															"selectedAuthSource",
															next[0] ?? null,
														);
													}
												}
											}}
										/>
										<FieldContent>
											<FieldLabel
												htmlFor={`auth-source-enabled-${source.source}`}
											>
												{source.displayName}
											</FieldLabel>
											<FieldDescription>
												Source key: {source.source}
											</FieldDescription>
										</FieldContent>
									</Field>
								);
							})
						)}
						{field.state.meta.errors.length > 0 ? (
							<p className="text-destructive text-xs">
								{field.state.meta.errors.join(", ")}
							</p>
						) : null}
					</fieldset>
				)}
			</form.Field>
		</section>
	);
}

function AdvancedDeveloperSettingsPanel({
	form,
}: {
	form: ClientSettingsForm;
}) {
	return (
		<section className="space-y-3" data-section="advanced-developer">
			<div className="space-y-1">
				<h3 className="font-semibold text-foreground text-sm">
					Developer settings
				</h3>
				<p className="text-muted-foreground text-xs">
					Trace and debug levels emit verbose runtime logs. Save settings to
					persist the change.
				</p>
			</div>
			<FieldSet>
				<form.Field name="logLevel">
					{(field) => (
						<Field>
							<FieldLabel htmlFor="client-settings-log-level">
								Log level
							</FieldLabel>
							<FieldContent>
								<Select
									onValueChange={(value) =>
										field.handleChange(value as ClientLogLevel)
									}
									value={field.state.value}
								>
									<SelectTrigger id="client-settings-log-level">
										<SelectValue placeholder="Select a log level" />
									</SelectTrigger>
									<SelectContent>
										{logLevelOptions.map((option) => (
											<SelectItem key={option} value={option}>
												{option}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</FieldContent>
						</Field>
					)}
				</form.Field>
			</FieldSet>
		</section>
	);
}
