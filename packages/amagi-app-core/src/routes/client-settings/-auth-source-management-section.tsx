import { firstValueFrom, take } from "rxjs";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { useAppServices } from "../../app";
import { Notice, NoticeTone } from "../../components/ui/notice";
import { SettingRow } from "../../components/ui/setting-row";
import { createForm } from "../../form";
import { useI18n } from "../../i18n";
import { ConnectionStatus } from "../../server-connection";
import type { ClientSettings } from "../../settings";

type AuthSourcesFormValues = {
	enabledAuthSources: string[];
};

function valuesFromAuthSourcesSettings(
	settings: ClientSettings,
): AuthSourcesFormValues {
	return {
		enabledAuthSources: [...settings.enabledAuthSources],
	};
}

export function AuthSourceManagementSection(props: {
	onClearSettingsPersistenceError: () => void;
	settingsPersistenceError: string | null;
}) {
	const { t } = useI18n();
	const {
		connectionSnapshot,
		currentSettings: settings,
		settings: settingsService,
	} = useAppServices();
	const [saveError, setSaveError] = createSignal<string | null>(null);

	const metaReachable = createMemo(
		() => connectionSnapshot().connectionStatus === ConnectionStatus.Reachable,
	);
	const sources = createMemo(() =>
		(connectionSnapshot().meta?.oidcSources ?? []).map((entry) => ({
			displayName: entry.displayName,
			source: entry.source,
		})),
	);
	const staleSources = createMemo(() => {
		const snapshot = connectionSnapshot();
		if (!metaReachable() || snapshot.meta === null) {
			return [];
		}
		return settings().enabledAuthSources.filter(
			(source) =>
				!snapshot.meta?.oidcSources.some((entry) => entry.source === source),
		);
	});

	const form = createForm<AuthSourcesFormValues>(() => ({
		defaultValues: valuesFromAuthSourcesSettings(settings()),
		onSubmit: async ({ value }) => {
			setSaveError(null);
			props.onClearSettingsPersistenceError();
			try {
				const currentSettings = settings();
				const enabled = value.enabledAuthSources;
				const selected =
					currentSettings.selectedAuthSource &&
					enabled.includes(currentSettings.selectedAuthSource)
						? currentSettings.selectedAuthSource
						: (enabled[0] ?? null);
				await settingsService.replaceSettings({
					...currentSettings,
					enabledAuthSources: enabled,
					selectedAuthSource: selected,
				});
				form.reset(
					valuesFromAuthSourcesSettings(
						await firstValueFrom(settingsService.settings$.pipe(take(1))),
					),
				);
			} catch (error) {
				setSaveError(error instanceof Error ? error.message : String(error));
				throw error;
			}
		},
	}));

	createEffect(
		() => settings(),
		(nextSettings) => {
			if (form.state.isDirty) {
				return;
			}
			form.reset(valuesFromAuthSourcesSettings(nextSettings));
		},
		{ defer: true },
	);

	const displayedSaveError = createMemo(
		() => saveError() ?? props.settingsPersistenceError,
	);

	return (
		<form
			onSubmit={(event) => {
				event.preventDefault();
				event.stopPropagation();
				void form.handleSubmit();
			}}
		>
			<SettingRow
				description={
					metaReachable()
						? t("settings.keepAtLeastOneEnabled")
						: t("settings.checkServerConnectionManageAuth")
				}
				section="auth-source-management"
				title={t("settings.authSourceManagement")}
			>
				<Show when={staleSources().length > 0}>
					<form.Field name="enabledAuthSources">
						{(field) => (
							<Notice
								section="stale-auth-sources"
								title={t("settings.noLongerOfferedServer")}
								tone={NoticeTone.Warning}
							>
								<p>{t("settings.removeTheseThenSaveAuth")}</p>
								<ul class="mt-2">
									<For each={staleSources()}>
										{(source) => (
											<li class="flex items-center justify-between gap-2">
												<span class="min-w-0 truncate font-mono text-[0.8125rem]">
													{source}
												</span>
												<button
													class="btn btn-ghost btn-sm"
													onClick={() => {
														field().handleChange(
															field().state.value.filter(
																(entry) => entry !== source,
															),
														);
													}}
													type="button"
												>
													{t("common.remove")}
												</button>
											</li>
										)}
									</For>
								</ul>
							</Notice>
						)}
					</form.Field>
				</Show>
				<form.Field
					name="enabledAuthSources"
					validators={{
						onChange: ({ value }) =>
							value.length === 0
								? t("settings.atLeastOneAuthSource")
								: undefined,
					}}
				>
					{(field) => (
						<fieldset
							aria-label={t("settings.enabledAuthSources")}
							class="min-w-0"
							disabled={!metaReachable()}
						>
							<Show
								fallback={
									<p class="muted">{t("settings.serverNotListedAnySources")}</p>
								}
								when={sources().length > 0}
							>
								<For each={sources()}>
									{(source) => {
										const enabled = createMemo(() =>
											field().state.value.includes(source.source),
										);
										return (
											<div class="flex items-start gap-3 py-2">
												<input
													aria-label={t("settings.enableSource", {
														source: source.displayName,
													})}
													checked={enabled()}
													class="checkbox checkbox-sm mt-0.5"
													disabled={!metaReachable()}
													id={`auth-source-enabled-${source.source}`}
													onChange={(event) => {
														const checked = event.currentTarget.checked;
														if (checked) {
															if (!enabled()) {
																field().handleChange([
																	...field().state.value,
																	source.source,
																]);
															}
														} else {
															field().handleChange(
																field().state.value.filter(
																	(entry) => entry !== source.source,
																),
															);
														}
													}}
													type="checkbox"
												/>
												<div class="min-w-0">
													<label
														class="block cursor-pointer"
														for={`auth-source-enabled-${source.source}`}
													>
														{source.displayName}
													</label>
													<p class="muted truncate font-mono text-xs">
														{source.source}
													</p>
												</div>
											</div>
										);
									}}
								</For>
							</Show>
							<Show when={field().state.meta.errors.length > 0}>
								<p class="text-error text-[0.8125rem]" role="alert">
									{field().state.meta.errors.join(", ")}
								</p>
							</Show>
						</fieldset>
					)}
				</form.Field>
				<Show when={displayedSaveError()}>
					{(errorMessage) => (
						<Notice tone={NoticeTone.Error}>{errorMessage()}</Notice>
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
								class="btn btn-primary btn-sm"
								disabled={
									!metaReachable() ||
									!state().canSubmit ||
									!state().isDirty ||
									state().isSubmitting
								}
								type="submit"
							>
								{state().isSubmitting
									? t("common.saving")
									: t("settings.saveAuthSources")}
							</button>
							<button
								class="btn btn-ghost btn-sm"
								disabled={!state().isDirty || state().isSubmitting}
								onClick={() => {
									setSaveError(null);
									props.onClearSettingsPersistenceError();
									form.reset(valuesFromAuthSourcesSettings(settings()));
								}}
								type="button"
							>
								{t("settings.resetAuthSources")}
							</button>
						</div>
					)}
				</form.Subscribe>
			</SettingRow>
		</form>
	);
}
