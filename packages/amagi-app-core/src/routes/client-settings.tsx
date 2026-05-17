import { Badge } from "@ethaxon/amagi-app-core/components/ui/badge";
import { Button } from "@ethaxon/amagi-app-core/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@ethaxon/amagi-app-core/components/ui/card";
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
	availableRuntimeSources,
	connectionStatusLabel,
	connectionStatusTone,
	selectedRuntimeSession,
	useAppCoreClientRuntime,
	useAppCoreClientRuntimeSnapshot,
} from "@ethaxon/amagi-app-core/infra/runtime";
import { ClientLogLevel } from "@ethaxon/amagi-auth-client";
import { createFileRoute } from "@tanstack/react-router";
import { RotateCcw, Save, ShieldCheck, ShieldOff, Wifi } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

const logLevelOptions = [
	ClientLogLevel.Error,
	ClientLogLevel.Warn,
	ClientLogLevel.Info,
	ClientLogLevel.Debug,
	ClientLogLevel.Trace,
] as const;

export const Route = createFileRoute("/client-settings")({
	component: ClientSettingsRouteComponent,
});

function ClientSettingsRouteComponent() {
	const runtime = useAppCoreClientRuntime();
	const snapshot = useAppCoreClientRuntimeSnapshot();
	const availableSources = availableRuntimeSources(snapshot);
	const selectedSession = selectedRuntimeSession(snapshot);
	const [apiBaseUrlDraft, setApiBaseUrlDraft] = useState(
		snapshot.settings.apiBaseUrl,
	);
	const [enabledSources, setEnabledSources] = useState<string[]>(
		snapshot.settings.enabledAuthSources,
	);
	const [selectedSource, setSelectedSource] = useState<string | null>(
		snapshot.settings.selectedAuthSource,
	);
	const [logLevel, setLogLevel] = useState(snapshot.settings.logLevel);

	useEffect(() => {
		setApiBaseUrlDraft(snapshot.settings.apiBaseUrl);
		setEnabledSources(snapshot.settings.enabledAuthSources);
		setSelectedSource(snapshot.settings.selectedAuthSource);
		setLogLevel(snapshot.settings.logLevel);
	}, [snapshot.settings]);

	const canSave = useMemo(() => {
		return (
			apiBaseUrlDraft.trim().length > 0 &&
			enabledSources.length > 0 &&
			selectedSource !== null
		);
	}, [apiBaseUrlDraft, enabledSources, selectedSource]);

	function toggleSource(source: string, checked: boolean) {
		setEnabledSources((current) => {
			if (checked) {
				return current.includes(source) ? current : [...current, source];
			}
			const next = current.filter((entry) => entry !== source);
			if (next.length === 0) {
				return current;
			}
			if (selectedSource && !next.includes(selectedSource)) {
				setSelectedSource(next[0] ?? null);
			}
			return next;
		});
	}

	async function saveSettings() {
		if (!selectedSource || enabledSources.length === 0) {
			return;
		}
		await runtime.updateSettings({
			...snapshot.settings,
			apiBaseUrl: apiBaseUrlDraft.trim(),
			enabledAuthSources: enabledSources,
			selectedAuthSource: enabledSources.includes(selectedSource)
				? selectedSource
				: (enabledSources[0] ?? null),
			logLevel,
		});
		await runtime.refreshMeta();
		await runtime.ensureReady();
	}

	return (
		<div className="space-y-6">
			<div className="space-y-2">
				<p className="font-medium text-[0.72rem] tracking-[0.24em] text-primary uppercase">
					Client Settings
				</p>
				<h1 className="font-heading text-3xl tracking-tight">
					Configure the local client runtime
				</h1>
				<p className="max-w-2xl text-muted-foreground">
					Dashboard hosts now keep only persistence and auth adapters. This page
					is the shared control plane for API base URL, enabled sources, source
					selection, session management, and log level.
				</p>
			</div>
			<div className="grid gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(20rem,0.85fr)]">
				<Card>
					<CardHeader>
						<CardTitle>Connection</CardTitle>
						<CardDescription>
							Save the client settings first, then check server reachability and
							load the allowed auth sources from `GET /api/client/meta`.
						</CardDescription>
					</CardHeader>
					<CardContent className="space-y-5">
						<div className="flex flex-wrap items-center gap-2">
							<Badge variant={connectionStatusTone(snapshot.connectionStatus)}>
								{connectionStatusLabel(snapshot.connectionStatus)}
							</Badge>
							<Badge variant="outline">Log level: {logLevel}</Badge>
						</div>
						<p className="rounded-xl border border-border/60 bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
							{snapshot.connectionMessage ??
								"No connection probe has completed yet."}
						</p>
						<FieldSet>
							<Field>
								<FieldLabel htmlFor="client-settings-api-base-url">
									API base URL
								</FieldLabel>
								<FieldContent>
									<Input
										id="client-settings-api-base-url"
										placeholder="http://127.0.0.1:7800"
										value={apiBaseUrlDraft}
										onChange={(event) => setApiBaseUrlDraft(event.target.value)}
									/>
									<FieldDescription>
										Dashboard development accepts `http://localhost` and
										`http://127.0.0.1`; non-local endpoints should use HTTPS.
									</FieldDescription>
								</FieldContent>
							</Field>
							<Field>
								<FieldLabel htmlFor="client-settings-log-level">
									Log level
								</FieldLabel>
								<FieldContent>
									<Select
										value={logLevel}
										onValueChange={(value) =>
											setLogLevel(value as typeof logLevel)
										}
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
						</FieldSet>
						<div className="flex flex-wrap gap-3">
							<Button disabled={!canSave} onClick={() => void saveSettings()}>
								<Save className="size-4" />
								Save settings
							</Button>
							<Button
								variant="outline"
								onClick={() => {
									setApiBaseUrlDraft(snapshot.settings.apiBaseUrl);
									setEnabledSources(snapshot.settings.enabledAuthSources);
									setSelectedSource(snapshot.settings.selectedAuthSource);
									setLogLevel(snapshot.settings.logLevel);
								}}
							>
								<RotateCcw className="size-4" />
								Reset draft
							</Button>
							<Button
								variant="secondary"
								onClick={() => {
									void runtime.refreshMeta();
									void runtime.ensureReady();
								}}
							>
								<Wifi className="size-4" />
								Check connection
							</Button>
						</div>
					</CardContent>
				</Card>
				<Card>
					<CardHeader>
						<CardTitle>Auth sources and sessions</CardTitle>
						<CardDescription>
							Enable one or more sources, pick the active one, then manage the
							current client session per source.
						</CardDescription>
					</CardHeader>
					<CardContent className="space-y-4">
						{availableSources.length > 0 ? (
							availableSources.map((source, index) => {
								const session = snapshot.sessions[source.source];
								const enabled = enabledSources.includes(source.source);
								const active = selectedSource === source.source;
								return (
									<div className="space-y-4" key={source.source}>
										<div className="rounded-xl border border-border/70 p-4">
											<div className="flex flex-wrap items-start justify-between gap-4">
												<div className="space-y-2">
													<div className="flex flex-wrap items-center gap-2">
														<p className="font-medium">{source.displayName}</p>
														{active ? <Badge>Selected</Badge> : null}
														{session?.authorizationHeader ? (
															<Badge variant="secondary">Signed in</Badge>
														) : null}
													</div>
													<p className="text-sm text-muted-foreground">
														{session?.message ?? `Source key: ${source.source}`}
													</p>
												</div>
												<div className="flex flex-wrap items-center gap-2">
													<Button
														variant={active ? "secondary" : "outline"}
														onClick={() => {
															setSelectedSource(source.source);
															runtime.selectSource(source.source);
														}}
													>
														<ShieldCheck className="size-4" />
														Use source
													</Button>
													<Button
														variant="ghost"
														onClick={() => {
															void runtime.login(source.source);
														}}
													>
														<ShieldCheck className="size-4" />
														Login
													</Button>
													<Button
														variant="ghost"
														onClick={() => {
															void runtime.logout(source.source);
														}}
													>
														<ShieldOff className="size-4" />
														Logout
													</Button>
												</div>
											</div>
											<Separator className="my-4" />
											<Field orientation="horizontal">
												<Checkbox
													checked={enabled}
													id={`auth-source-enabled-${source.source}`}
													onCheckedChange={(checked) =>
														toggleSource(source.source, checked === true)
													}
												/>
												<FieldContent>
													<FieldLabel
														htmlFor={`auth-source-enabled-${source.source}`}
													>
														Enable source
													</FieldLabel>
													<FieldDescription>
														At least one auth source must remain enabled so the
														client can derive a selected source.
													</FieldDescription>
												</FieldContent>
											</Field>
										</div>
										{index < availableSources.length - 1 ? <Separator /> : null}
									</div>
								);
							})
						) : (
							<p className="rounded-xl border border-dashed border-border/70 px-4 py-3 text-sm text-muted-foreground">
								No auth source is available yet. Save settings and check the
								connection to load source metadata from the server.
							</p>
						)}
						<div className="rounded-xl border border-border/70 bg-muted/30 px-4 py-3 text-sm">
							<p className="font-medium">Current session</p>
							<p className="mt-1 text-muted-foreground">
								{selectedSession
									? `${selectedSession.displayName} is the active source for request authorization.`
									: "No source is currently selected."}
							</p>
						</div>
					</CardContent>
				</Card>
			</div>
		</div>
	);
}
