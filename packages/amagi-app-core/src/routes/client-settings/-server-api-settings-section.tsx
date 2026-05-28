import { Badge } from "@ethaxon/amagi-app-core/components/ui/badge";
import { Button } from "@ethaxon/amagi-app-core/components/ui/button";
import {
	Field,
	FieldContent,
	FieldDescription,
	FieldLabel,
	FieldSet,
} from "@ethaxon/amagi-app-core/components/ui/field";
import { Input } from "@ethaxon/amagi-app-core/components/ui/input";
import {
	connectionStatusLabel,
	connectionStatusTone,
} from "@ethaxon/amagi-app-core/infra/app";
import {
	createInitialEndpointsSnapshot,
	type EndpointsSnapshot,
	isEndpointsSnapshotAvailable,
	useAppCoreEndpointSnapshot,
	useAppCoreEndpointsService,
} from "@ethaxon/amagi-app-core/infra/endpoints";
import {
	useAppCoreSettings,
	useAppCoreSettingsService,
} from "@ethaxon/amagi-app-core/infra/settings";
import { useForm } from "@tanstack/react-form";
import { RotateCcw, Save, Wifi } from "lucide-react";
import { useEffect, useState } from "react";
import { firstValueFrom, take } from "rxjs";
import type { ClientSettingsV1 } from "../../infra/settings";

type ServerApiFormValues = {
	apiBaseUrl: string;
};

function resolveApiBaseUrlSavePlan(options: {
	savedApiBaseUrl: string;
	draftApiBaseUrl: string;
	draftEndpointSnapshot: EndpointsSnapshot;
}): {
	apiBaseUrlToPersist: string;
	probedSnapshotToCommit: EndpointsSnapshot | null;
} {
	const savedApiBaseUrl = options.savedApiBaseUrl.trim();
	const draftApiBaseUrl = options.draftApiBaseUrl.trim();
	if (draftApiBaseUrl === savedApiBaseUrl) {
		return {
			apiBaseUrlToPersist: draftApiBaseUrl,
			probedSnapshotToCommit: null,
		};
	}

	if (
		options.draftEndpointSnapshot.apiBaseUrl !== draftApiBaseUrl ||
		!isEndpointsSnapshotAvailable(options.draftEndpointSnapshot)
	) {
		return {
			apiBaseUrlToPersist: savedApiBaseUrl,
			probedSnapshotToCommit: null,
		};
	}

	return {
		apiBaseUrlToPersist: draftApiBaseUrl,
		probedSnapshotToCommit: options.draftEndpointSnapshot,
	};
}

function valuesFromServerApiSettings(
	settings: ClientSettingsV1,
): ServerApiFormValues {
	return {
		apiBaseUrl: settings.apiBaseUrl,
	};
}

export function ServerApiSettingsSection({
	onClearSettingsPersistenceError,
	settingsPersistenceError,
}: {
	onClearSettingsPersistenceError: () => void;
	settingsPersistenceError: string | null;
}) {
	const endpointSnapshot = useAppCoreEndpointSnapshot();
	const endpointsService = useAppCoreEndpointsService();
	const settings = useAppCoreSettings();
	const settingsService = useAppCoreSettingsService();
	const [saveError, setSaveError] = useState<string | null>(null);
	const [isCheckingConnection, setIsCheckingConnection] = useState(false);
	const [draftEndpointSnapshot, setDraftEndpointSnapshot] =
		useState<EndpointsSnapshot>(() => endpointSnapshot);
	const form = useForm({
		defaultValues: valuesFromServerApiSettings(settings),
		onSubmit: async ({ value }) => {
			setSaveError(null);
			onClearSettingsPersistenceError();
			try {
				const draftApiBaseUrl = value.apiBaseUrl.trim();
				const { apiBaseUrlToPersist, probedSnapshotToCommit } =
					resolveApiBaseUrlSavePlan({
						savedApiBaseUrl: settings.apiBaseUrl,
						draftApiBaseUrl,
						draftEndpointSnapshot,
					});

				if (
					draftApiBaseUrl !== settings.apiBaseUrl.trim() &&
					probedSnapshotToCommit === null
				) {
					setSaveError(
						"Check connection must succeed before applying a new API base URL.",
					);
					return;
				}

				if (probedSnapshotToCommit !== null) {
					await firstValueFrom(
						endpointsService.commitProbedSnapshot$(probedSnapshotToCommit),
					);
				}
				await settingsService.replaceSettings({
					...settings,
					apiBaseUrl: apiBaseUrlToPersist,
				});
				form.reset(
					valuesFromServerApiSettings(
						await firstValueFrom(settingsService.settings$.pipe(take(1))),
					),
				);
			} catch (error) {
				setSaveError(error instanceof Error ? error.message : String(error));
				throw error;
			}
		},
	});

	useEffect(
		function syncServerApiFormFromSavedSettings() {
			if (form.state.isDirty) {
				return;
			}
			form.reset(valuesFromServerApiSettings(settings));
		},
		[form, settings],
	);

	useEffect(
		function syncSavedEndpointSnapshotIntoCleanDraft() {
			if (form.state.isDirty) {
				return;
			}
			setDraftEndpointSnapshot(endpointSnapshot);
			setSaveError(null);
		},
		[endpointSnapshot, form.state.isDirty],
	);

	useEffect(
		function syncDraftSnapshotWithDraftApiBaseUrl() {
			const draftApiBaseUrl = form.state.values.apiBaseUrl.trim();
			setDraftEndpointSnapshot((current) =>
				current.apiBaseUrl === draftApiBaseUrl
					? current
					: createInitialEndpointsSnapshot(draftApiBaseUrl),
			);
		},
		[form.state.values.apiBaseUrl],
	);

	const canApplyCheckedEndpoint =
		form.state.values.apiBaseUrl.trim() === settings.apiBaseUrl.trim() ||
		(draftEndpointSnapshot.apiBaseUrl === form.state.values.apiBaseUrl.trim() &&
			isEndpointsSnapshotAvailable(draftEndpointSnapshot));
	const displayedSaveError = saveError ?? settingsPersistenceError;

	async function checkDraftConnection(
		apiBaseUrl: string,
	): Promise<EndpointsSnapshot> {
		setSaveError(null);
		onClearSettingsPersistenceError();
		setIsCheckingConnection(true);
		try {
			const probedSnapshot = await firstValueFrom(
				endpointsService.probeServerMeta$(apiBaseUrl),
			);
			setDraftEndpointSnapshot(probedSnapshot);
			if (probedSnapshot.apiBaseUrl === settings.apiBaseUrl.trim()) {
				await firstValueFrom(
					endpointsService.commitProbedSnapshot$(probedSnapshot),
				);
			}
			return probedSnapshot;
		} finally {
			setIsCheckingConnection(false);
		}
	}

	return (
		<form
			className="space-y-4"
			onSubmit={(event) => {
				event.preventDefault();
				event.stopPropagation();
				void form.handleSubmit();
			}}
		>
			<section className="space-y-4" data-section="server-api">
				<div className="space-y-1">
					<h3 className="font-semibold text-foreground text-sm">
						Server API settings
					</h3>
					<p className="text-muted-foreground text-xs">
						Check validates the current draft endpoint locally. Apply endpoint
						only commits a checked endpoint draft.
					</p>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					<Badge
						variant={connectionStatusTone(
							draftEndpointSnapshot.connectionStatus,
						)}
					>
						{connectionStatusLabel(draftEndpointSnapshot.connectionStatus)}
					</Badge>
				</div>
				<p className="rounded-xl border border-border/60 bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
					{draftEndpointSnapshot.connectionMessage ??
						"No connection probe has completed yet."}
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
				{displayedSaveError ? (
					<p
						className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-2 text-destructive text-xs"
						data-section="server-api-error"
					>
						{displayedSaveError}
					</p>
				) : null}
				<form.Subscribe
					selector={(state) => ({
						canSubmit: state.canSubmit,
						isDirty: state.isDirty,
						isSubmitting: state.isSubmitting,
					})}
				>
					{({ canSubmit, isDirty, isSubmitting }) => (
						<div className="flex flex-wrap gap-3">
							<Button
								disabled={
									!canSubmit ||
									!isDirty ||
									isSubmitting ||
									isCheckingConnection ||
									!canApplyCheckedEndpoint
								}
								type="submit"
							>
								<Save className="size-4" />
								{isSubmitting ? "Applying..." : "Apply endpoint"}
							</Button>
							<Button
								disabled={!isDirty || isSubmitting}
								onClick={() => {
									setSaveError(null);
									onClearSettingsPersistenceError();
									form.reset(valuesFromServerApiSettings(settings));
									setDraftEndpointSnapshot(endpointSnapshot);
								}}
								type="button"
								variant="outline"
							>
								<RotateCcw className="size-4" />
								Reset endpoint draft
							</Button>
							<Button
								disabled={isSubmitting || isCheckingConnection}
								onClick={() => {
									void checkDraftConnection(form.state.values.apiBaseUrl);
								}}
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
		</form>
	);
}
