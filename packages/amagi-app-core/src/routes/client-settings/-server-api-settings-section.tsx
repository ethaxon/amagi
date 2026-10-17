import {
	connectionStatusLabel,
	connectionStatusTone,
} from "@ethaxon/amagi-app-core/infra/app";
import {
	createCheckingEndpointsSnapshot,
	createInitialEndpointsSnapshot,
	type EndpointsSnapshot,
	isReachableEndpointsSnapshot,
	type ReachableEndpointsSnapshot,
	useAppCoreEndpointSnapshot,
	useAppCoreEndpointsService,
} from "@ethaxon/amagi-app-core/infra/endpoints";
import { createForm } from "@ethaxon/amagi-app-core/infra/form";
import { useAppCoreMessageService } from "@ethaxon/amagi-app-core/infra/message";
import {
	type ClientSettingsV1,
	normalizeSettingsApiBaseUrl,
	useAppCoreSettings,
	useAppCoreSettingsService,
} from "@ethaxon/amagi-app-core/infra/settings";
import { RotateCcw, Save, Wifi } from "@lucide/solid";
import { firstValueFrom, take, takeLast } from "rxjs";
import { createEffect, createMemo, createSignal, Show } from "solid-js";
import { ConnectionStatus } from "../../infra/endpoints/core";

type ServerApiFormValues = {
	apiBaseUrl: string;
};

function resolveApiBaseUrlSavePlan(options: {
	savedApiBaseUrl: string;
	draftApiBaseUrl: string;
	draftEndpointSnapshot: EndpointsSnapshot;
}): {
	apiBaseUrlToPersist: string;
	probedSnapshotToCommit: ReachableEndpointsSnapshot | null;
} {
	const savedApiBaseUrl = normalizeSettingsApiBaseUrl(options.savedApiBaseUrl);
	const draftApiBaseUrl = normalizeSettingsApiBaseUrl(options.draftApiBaseUrl);
	if (draftApiBaseUrl === savedApiBaseUrl) {
		return {
			apiBaseUrlToPersist: draftApiBaseUrl,
			probedSnapshotToCommit: null,
		};
	}

	if (
		options.draftEndpointSnapshot.apiBaseUrl !== draftApiBaseUrl ||
		!isReachableEndpointsSnapshot(options.draftEndpointSnapshot)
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

function describeDraftEndpointSnapshot(snapshot: EndpointsSnapshot): string {
	switch (snapshot.connectionStatus) {
		case ConnectionStatus.Reachable: {
			const sourceCount = snapshot.meta.oidcSources.length;
			return `Connected. ${sourceCount} auth source${sourceCount === 1 ? "" : "s"} available.`;
		}
		case ConnectionStatus.Unreachable:
			return (
				snapshot.connectionMessage ??
				"Connection check failed for this endpoint."
			);
		case ConnectionStatus.Checking:
			return "Checking connection...";
		case ConnectionStatus.Unknown:
			return "No connection probe has completed yet.";
	}
}

function valuesFromServerApiSettings(
	settings: ClientSettingsV1,
): ServerApiFormValues {
	return {
		apiBaseUrl: settings.apiBaseUrl,
	};
}

export function ServerApiSettingsSection(props: {
	onClearSettingsPersistenceError: () => void;
	settingsPersistenceError: string | null;
}) {
	const endpointSnapshot = useAppCoreEndpointSnapshot();
	const endpointsService = useAppCoreEndpointsService();
	const messageService = useAppCoreMessageService();
	const settings = useAppCoreSettings();
	const settingsService = useAppCoreSettingsService();

	const [saveError, setSaveError] = createSignal<string | null>(null);
	const [isCheckingConnection, setIsCheckingConnection] = createSignal(false);
	const [probedDraftSnapshot, setProbedDraftSnapshot] =
		createSignal<EndpointsSnapshot | null>(null);

	const form = createForm<ServerApiFormValues>(() => ({
		defaultValues: valuesFromServerApiSettings(settings()),
		onSubmit: async ({ value }) => {
			setSaveError(null);
			props.onClearSettingsPersistenceError();
			try {
				const currentSettings = settings();
				const draftApiBaseUrl = normalizeSettingsApiBaseUrl(value.apiBaseUrl);
				const { apiBaseUrlToPersist, probedSnapshotToCommit } =
					resolveApiBaseUrlSavePlan({
						savedApiBaseUrl: currentSettings.apiBaseUrl,
						draftApiBaseUrl,
						draftEndpointSnapshot: draftEndpointSnapshot(),
					});

				if (
					draftApiBaseUrl !== currentSettings.apiBaseUrl &&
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
					...currentSettings,
					apiBaseUrl: apiBaseUrlToPersist,
				});
				messageService.success("Server API settings applied", {
					description: `Using ${apiBaseUrlToPersist}`,
				});
				setProbedDraftSnapshot(null);
				form.reset(
					valuesFromServerApiSettings(
						await firstValueFrom(settingsService.settings$.pipe(take(1))),
					),
				);
			} catch (error) {
				const errorMessage =
					error instanceof Error ? error.message : String(error);
				setSaveError(errorMessage);
				messageService.error("Failed to apply API endpoint", {
					description: errorMessage,
				});
				throw error;
			}
		},
	}));

	const formDraftApiBaseUrl = form.useStore((state) => state.values.apiBaseUrl);
	const isFormDirty = form.useStore((state) => state.isDirty);

	createEffect(
		() => settings(),
		(nextSettings) => {
			if (form.state.isDirty) {
				return;
			}
			form.reset(valuesFromServerApiSettings(nextSettings));
		},
		{ defer: true },
	);

	createEffect(
		() => ({ snapshot: endpointSnapshot(), dirty: isFormDirty() }),
		({ dirty }) => {
			if (dirty) {
				return;
			}
			setProbedDraftSnapshot(null);
			setSaveError(null);
		},
		{ defer: true },
	);

	const draftEndpointSnapshot = createMemo<EndpointsSnapshot>(() => {
		const normalizedDraft = normalizeSettingsApiBaseUrl(formDraftApiBaseUrl());
		const probed = probedDraftSnapshot();
		if (probed && probed.apiBaseUrl === normalizedDraft) {
			return probed;
		}
		const saved = endpointSnapshot();
		if (saved.apiBaseUrl === normalizedDraft) {
			return saved;
		}
		return createInitialEndpointsSnapshot(normalizedDraft);
	});

	const canApplyCheckedEndpoint = createMemo(() => {
		const normalizedDraft = normalizeSettingsApiBaseUrl(formDraftApiBaseUrl());
		const currentDraftSnapshot = draftEndpointSnapshot();
		return (
			normalizedDraft === settings().apiBaseUrl ||
			(currentDraftSnapshot.apiBaseUrl === normalizedDraft &&
				isReachableEndpointsSnapshot(currentDraftSnapshot))
		);
	});

	const displayedSaveError = createMemo(
		() => saveError() ?? props.settingsPersistenceError,
	);

	async function checkDraftConnection(
		apiBaseUrl: string,
	): Promise<EndpointsSnapshot> {
		const normalizedApiBaseUrl = normalizeSettingsApiBaseUrl(apiBaseUrl);
		setSaveError(null);
		props.onClearSettingsPersistenceError();
		setIsCheckingConnection(true);
		setProbedDraftSnapshot(
			createCheckingEndpointsSnapshot(normalizedApiBaseUrl),
		);
		try {
			const probedSnapshot = await firstValueFrom(
				endpointsService.probeServerMeta$(apiBaseUrl).pipe(takeLast(1)),
			);
			setProbedDraftSnapshot(probedSnapshot);
			if (!isReachableEndpointsSnapshot(probedSnapshot)) {
				messageService.error("Connection check failed", {
					description:
						probedSnapshot.connectionMessage ??
						"Connection check failed for this endpoint.",
				});
				return probedSnapshot;
			}

			if (probedSnapshot.apiBaseUrl === settings().apiBaseUrl) {
				await firstValueFrom(
					endpointsService.commitProbedSnapshot$(probedSnapshot),
				);
			}
			return probedSnapshot;
		} catch (error) {
			const errorMessage =
				error instanceof Error ? error.message : String(error);
			setSaveError(errorMessage);
			messageService.error("Connection check failed", {
				description: errorMessage,
			});
			throw error;
		} finally {
			setIsCheckingConnection(false);
		}
	}

	return (
		<form
			class="space-y-4"
			onSubmit={(event) => {
				event.preventDefault();
				event.stopPropagation();
				void form.handleSubmit();
			}}
		>
			<section class="space-y-4" data-section="server-api">
				<div class="space-y-1">
					<h3 class="font-semibold text-base-content text-sm">
						Server API settings
					</h3>
					<p class="text-base-content/70 text-xs">
						Check validates the current draft endpoint locally. Apply endpoint
						only commits a checked endpoint draft.
					</p>
				</div>
				<div class="flex flex-wrap items-center gap-2">
					<span
						class={[
							"badge badge-sm",
							connectionStatusTone(draftEndpointSnapshot().connectionStatus),
						]}
					>
						{connectionStatusLabel(draftEndpointSnapshot().connectionStatus)}
					</span>
				</div>
				<p class="rounded-box border border-base-300 bg-base-200/60 px-4 py-3 text-base-content/75 text-sm">
					{describeDraftEndpointSnapshot(draftEndpointSnapshot())}
				</p>
				<fieldset class="fieldset gap-2">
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
							<div class="space-y-1.5">
								<label
									class="label font-medium text-sm"
									for="client-settings-api-base-url"
								>
									API base URL
								</label>
								<input
									class="input input-bordered w-full"
									id="client-settings-api-base-url"
									name={field().name}
									onBlur={() => field().handleBlur()}
									onChange={(event) =>
										field().handleChange(event.currentTarget.value)
									}
									onInput={(event) =>
										field().handleChange(event.currentTarget.value)
									}
									placeholder="http://127.0.0.1:7800"
									type="text"
									value={field().state.value}
								/>
								<p class="text-base-content/60 text-xs">
									Local development accepts `http://localhost` and
									`http://127.0.0.1`; non-local endpoints must use HTTPS.
								</p>
								<Show when={field().state.meta.errors.length > 0}>
									<p class="text-error text-xs">
										{field().state.meta.errors.join(", ")}
									</p>
								</Show>
							</div>
						)}
					</form.Field>
				</fieldset>
				<Show when={displayedSaveError()}>
					{(errorMessage) => (
						<p
							class="alert alert-error alert-soft py-2 text-xs"
							data-section="server-api-error"
						>
							{errorMessage()}
						</p>
					)}
				</Show>
				<form.Subscribe
					selector={(state) => ({
						canSubmit: state.canSubmit,
						isDirty: state.isDirty,
						isSubmitting: state.isSubmitting,
					})}
				>
					{(state) => (
						<div class="flex flex-wrap gap-3">
							<button
								class="btn btn-primary btn-sm"
								disabled={
									!state().canSubmit ||
									!state().isDirty ||
									state().isSubmitting ||
									isCheckingConnection() ||
									!canApplyCheckedEndpoint()
								}
								type="submit"
							>
								<Save class="size-4" />
								{state().isSubmitting ? "Applying..." : "Apply endpoint"}
							</button>
							<button
								class="btn btn-outline btn-sm"
								disabled={!state().isDirty || state().isSubmitting}
								onClick={() => {
									setSaveError(null);
									props.onClearSettingsPersistenceError();
									form.reset(valuesFromServerApiSettings(settings()));
									setProbedDraftSnapshot(null);
								}}
								type="button"
							>
								<RotateCcw class="size-4" />
								Reset endpoint draft
							</button>
							<button
								class="btn btn-secondary btn-sm"
								disabled={state().isSubmitting || isCheckingConnection()}
								onClick={() => {
									void checkDraftConnection(form.state.values.apiBaseUrl);
								}}
								type="button"
							>
								<Wifi class="size-4" />
								{isCheckingConnection() ? "Checking..." : "Check connection"}
							</button>
						</div>
					)}
				</form.Subscribe>
			</section>
		</form>
	);
}
