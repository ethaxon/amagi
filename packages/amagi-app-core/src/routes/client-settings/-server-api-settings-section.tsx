import { firstValueFrom, take, takeLast } from "rxjs";
import { createEffect, createMemo, createSignal, Show } from "solid-js";
import { toast } from "solid-sonner";
import { useAppServices } from "../../app";
import { Field } from "../../components/ui/field";
import { Notice, NoticeTone } from "../../components/ui/notice";
import { SettingRow } from "../../components/ui/setting-row";
import { StatusText } from "../../components/ui/status-text";
import { createForm } from "../../form";
import { type Translate, useI18n } from "../../i18n";
import {
	type ConnectionSnapshot,
	createCheckingConnectionSnapshot,
	createInitialConnectionSnapshot,
	isReachableConnectionSnapshot,
	type ReachableConnectionSnapshot,
} from "../../server-connection";
import { normalizeApiBaseUrl } from "../../server-connection/settings";
import { ConnectionStatus } from "../../server-connection/snapshot";
import { connectionStatusTone } from "../../server-connection/status-labels";
import type { ClientSettings } from "../../settings";

type ServerApiFormValues = {
	apiBaseUrl: string;
};

function resolveApiBaseUrlSavePlan(options: {
	savedApiBaseUrl: string;
	draftApiBaseUrl: string;
	draftConnectionSnapshot: ConnectionSnapshot;
}): {
	apiBaseUrlToPersist: string;
	probedSnapshotToCommit: ReachableConnectionSnapshot | null;
} {
	const savedApiBaseUrl = normalizeApiBaseUrl(options.savedApiBaseUrl);
	const draftApiBaseUrl = normalizeApiBaseUrl(options.draftApiBaseUrl);
	if (draftApiBaseUrl === savedApiBaseUrl) {
		return {
			apiBaseUrlToPersist: draftApiBaseUrl,
			probedSnapshotToCommit: null,
		};
	}

	if (
		options.draftConnectionSnapshot.apiBaseUrl !== draftApiBaseUrl ||
		!isReachableConnectionSnapshot(options.draftConnectionSnapshot)
	) {
		return {
			apiBaseUrlToPersist: savedApiBaseUrl,
			probedSnapshotToCommit: null,
		};
	}

	return {
		apiBaseUrlToPersist: draftApiBaseUrl,
		probedSnapshotToCommit: options.draftConnectionSnapshot,
	};
}

/** The origin a host has to be granted first; local development needs none. */
function selfHostedOrigin(apiBaseUrl: string): string | null {
	const trimmed = apiBaseUrl.trim();
	if (!URL.canParse(trimmed)) {
		return null;
	}
	const { hostname, origin, protocol } = new URL(trimmed);
	return protocol === "https:" &&
		hostname !== "localhost" &&
		hostname !== "127.0.0.1"
		? origin
		: null;
}

function describeDraftConnectionSnapshot(
	snapshot: ConnectionSnapshot,
	t: Translate,
): string {
	switch (snapshot.connectionStatus) {
		case ConnectionStatus.Reachable: {
			const sourceCount = snapshot.meta.oidcSources.length;
			return t("settings.connectedCountAuthSourceAvailable", {
				count: sourceCount,
			});
		}
		case ConnectionStatus.Unreachable:
			return (
				snapshot.connectionMessage ??
				t("settings.connectionCheckFailedEndpoint")
			);
		case ConnectionStatus.Checking:
			return t("settings.checkingConnection");
		case ConnectionStatus.Unknown:
			return t("settings.notCheckedYet");
	}
}

function valuesFromServerApiSettings(
	settings: ClientSettings,
): ServerApiFormValues {
	return {
		apiBaseUrl: settings.apiBaseUrl,
	};
}

export function ServerApiSettingsSection(props: {
	onClearSettingsPersistenceError: () => void;
	settingsPersistenceError: string | null;
}) {
	const { t } = useI18n();
	const {
		connectionSnapshot,
		serverConnection: serverConnectionService,
		currentSettings: settings,
		settings: settingsService,
		requestOriginPermission,
	} = useAppServices();

	const [saveError, setSaveError] = createSignal<string | null>(null);
	const [isCheckingConnection, setIsCheckingConnection] = createSignal(false);
	const [probedDraftSnapshot, setProbedDraftSnapshot] =
		createSignal<ConnectionSnapshot | null>(null);

	const form = createForm<ServerApiFormValues>(() => ({
		defaultValues: valuesFromServerApiSettings(settings()),
		onSubmit: async ({ value }) => {
			setSaveError(null);
			props.onClearSettingsPersistenceError();
			try {
				const currentSettings = settings();
				const draftApiBaseUrl = normalizeApiBaseUrl(value.apiBaseUrl);
				const { apiBaseUrlToPersist, probedSnapshotToCommit } =
					resolveApiBaseUrlSavePlan({
						savedApiBaseUrl: currentSettings.apiBaseUrl,
						draftApiBaseUrl,
						draftConnectionSnapshot: draftConnectionSnapshot(),
					});

				if (
					draftApiBaseUrl !== currentSettings.apiBaseUrl &&
					probedSnapshotToCommit === null
				) {
					setSaveError(t("settings.checkConnectionMustSucceedBefore"));
					return;
				}

				if (probedSnapshotToCommit !== null) {
					await firstValueFrom(
						serverConnectionService.commitProbedSnapshot$(
							probedSnapshotToCommit,
						),
					);
				}
				await settingsService.replaceSettings({
					...currentSettings,
					apiBaseUrl: apiBaseUrlToPersist,
				});
				toast.success(t("settings.serverApiSettingsApplied"), {
					description: t("settings.usingUrl", { url: apiBaseUrlToPersist }),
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
				toast.error(t("settings.failedToApplyApiEndpoint"), {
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
		() => ({ snapshot: connectionSnapshot(), dirty: isFormDirty() }),
		({ dirty }) => {
			if (dirty) {
				return;
			}
			setProbedDraftSnapshot(null);
			setSaveError(null);
		},
		{ defer: true },
	);

	const draftConnectionSnapshot = createMemo<ConnectionSnapshot>(() => {
		const normalizedDraft = normalizeApiBaseUrl(formDraftApiBaseUrl());
		const probed = probedDraftSnapshot();
		if (probed && probed.apiBaseUrl === normalizedDraft) {
			return probed;
		}
		const saved = connectionSnapshot();
		if (saved.apiBaseUrl === normalizedDraft) {
			return saved;
		}
		return createInitialConnectionSnapshot(normalizedDraft);
	});

	const canApplyCheckedEndpoint = createMemo(() => {
		const normalizedDraft = normalizeApiBaseUrl(formDraftApiBaseUrl());
		const currentDraftSnapshot = draftConnectionSnapshot();
		return (
			normalizedDraft === settings().apiBaseUrl ||
			(currentDraftSnapshot.apiBaseUrl === normalizedDraft &&
				isReachableConnectionSnapshot(currentDraftSnapshot))
		);
	});

	const displayedSaveError = createMemo(
		() => saveError() ?? props.settingsPersistenceError,
	);

	/** Nothing may be awaited before the request: it has to stem from the click. */
	async function ensureOriginPermission(apiBaseUrl: string): Promise<boolean> {
		const origin = selfHostedOrigin(apiBaseUrl);
		if (!origin || !requestOriginPermission) {
			return true;
		}
		let reason = "";
		try {
			if (await requestOriginPermission(origin)) {
				return true;
			}
		} catch (error) {
			reason = ` ${error instanceof Error ? error.message : String(error)}`;
		}
		const message = `${t("settings.amagiNotAllowedReachOrigin", { origin })}${reason}`;
		setSaveError(message);
		toast.error(t("settings.accessWasNotGranted"), {
			description: message,
		});
		return false;
	}

	async function checkDraftConnection(
		apiBaseUrl: string,
	): Promise<ConnectionSnapshot | null> {
		const normalizedApiBaseUrl = normalizeApiBaseUrl(apiBaseUrl);
		setSaveError(null);
		props.onClearSettingsPersistenceError();
		setIsCheckingConnection(true);
		if (!(await ensureOriginPermission(apiBaseUrl))) {
			setIsCheckingConnection(false);
			return null;
		}
		setProbedDraftSnapshot(
			createCheckingConnectionSnapshot(normalizedApiBaseUrl),
		);
		try {
			const probedSnapshot = await firstValueFrom(
				serverConnectionService.probeServerMeta$(apiBaseUrl).pipe(takeLast(1)),
			);
			setProbedDraftSnapshot(probedSnapshot);
			if (!isReachableConnectionSnapshot(probedSnapshot)) {
				toast.error(t("settings.connectionCheckFailed"), {
					description:
						probedSnapshot.connectionMessage ??
						t("settings.connectionCheckFailedEndpoint"),
				});
				return probedSnapshot;
			}

			if (probedSnapshot.apiBaseUrl === settings().apiBaseUrl) {
				await firstValueFrom(
					serverConnectionService.commitProbedSnapshot$(probedSnapshot),
				);
			}
			return probedSnapshot;
		} catch (error) {
			const errorMessage =
				error instanceof Error ? error.message : String(error);
			setSaveError(errorMessage);
			toast.error(t("settings.connectionCheckFailed"), {
				description: errorMessage,
			});
			throw error;
		} finally {
			setIsCheckingConnection(false);
		}
	}

	return (
		<form
			onSubmit={(event) => {
				event.preventDefault();
				event.stopPropagation();
				void ensureOriginPermission(form.state.values.apiBaseUrl).then(
					(granted) => (granted ? form.handleSubmit() : undefined),
				);
			}}
		>
			<SettingRow
				description={t("settings.checkAddressFirstUsedOnly")}
				section="server-api"
				title={t("settings.serverApiSettings")}
			>
				<StatusText
					label={describeDraftConnectionSnapshot(draftConnectionSnapshot(), t)}
					tone={connectionStatusTone(
						draftConnectionSnapshot().connectionStatus,
					)}
				/>
				<form.Field
					name="apiBaseUrl"
					validators={{
						onChange: ({ value }) =>
							value.trim().length === 0
								? t("settings.apiBaseUrlIsRequired")
								: undefined,
					}}
				>
					{(field) => (
						<Field
							error={
								field().state.meta.errors.length > 0
									? field().state.meta.errors.join(", ")
									: null
							}
							for="client-settings-api-base-url"
							hint={t("settings.anythingOtherThanLocalhostOr")}
							label={t("settings.apiBaseUrl")}
						>
							<input
								aria-describedby="client-settings-api-base-url-hint"
								autocapitalize="none"
								class="input w-full font-mono"
								id="client-settings-api-base-url"
								inputmode="url"
								name={field().name}
								onBlur={() => field().handleBlur()}
								onChange={(event) =>
									field().handleChange(event.currentTarget.value)
								}
								onInput={(event) =>
									field().handleChange(event.currentTarget.value)
								}
								placeholder="http://127.0.0.1:7800"
								spellcheck="false"
								type="text"
								value={field().state.value}
							/>
						</Field>
					)}
				</form.Field>
				<Show when={displayedSaveError()}>
					{(errorMessage) => (
						<Notice section="server-api-error" tone={NoticeTone.Error}>
							{errorMessage()}
						</Notice>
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
						<div class="flex flex-wrap gap-2">
							<button
								class="btn btn-sm"
								disabled={state().isSubmitting || isCheckingConnection()}
								onClick={() => {
									void checkDraftConnection(form.state.values.apiBaseUrl);
								}}
								type="button"
							>
								{isCheckingConnection()
									? t("settings.checking")
									: t("settings.checkConnection")}
							</button>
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
								{state().isSubmitting
									? t("settings.applying")
									: t("settings.applyEndpoint")}
							</button>
							<button
								class="btn btn-ghost btn-sm"
								disabled={!state().isDirty || state().isSubmitting}
								onClick={() => {
									setSaveError(null);
									props.onClearSettingsPersistenceError();
									form.reset(valuesFromServerApiSettings(settings()));
									setProbedDraftSnapshot(null);
								}}
								type="button"
							>
								{t("settings.resetEndpointDraft")}
							</button>
						</div>
					)}
				</form.Subscribe>
			</SettingRow>
		</form>
	);
}
