import { firstValueFrom, take } from "rxjs";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { useAppServices } from "../../app";
import { Field } from "../../components/ui/field";
import { Notice, NoticeTone } from "../../components/ui/notice";
import { SettingRow } from "../../components/ui/setting-row";
import type { DevToolSettings } from "../../dev-tools";
import { createForm } from "../../form";
import { useI18n } from "../../i18n";
import { ClientLogLevel } from "../../logging";

const logLevelOptions = [
	ClientLogLevel.Error,
	ClientLogLevel.Warn,
	ClientLogLevel.Info,
	ClientLogLevel.Debug,
	ClientLogLevel.Trace,
] as const;

function valuesFromDeveloperSettings(
	settings: DevToolSettings,
): DevToolSettings {
	return {
		logLevel: settings.logLevel,
	};
}

export function AdvancedDeveloperSettingsPanel(props: {
	onClearSettingsPersistenceError: () => void;
	settingsPersistenceError: string | null;
}) {
	const { t } = useI18n();
	const { currentSettings: settings, settings: settingsService } =
		useAppServices();
	const [saveError, setSaveError] = createSignal<string | null>(null);

	const form = createForm<DevToolSettings>(() => ({
		defaultValues: valuesFromDeveloperSettings(settings()),
		onSubmit: async ({ value }) => {
			setSaveError(null);
			props.onClearSettingsPersistenceError();
			try {
				await settingsService.updateLogLevel(value.logLevel);
				form.reset(
					valuesFromDeveloperSettings(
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
			form.reset(valuesFromDeveloperSettings(nextSettings));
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
				description={t("settings.debugTracePrintMuchMore")}
				section="advanced-developer"
				title={t("settings.developerSettings")}
			>
				<form.Field name="logLevel">
					{(field) => (
						<Field
							for="client-settings-log-level"
							label={t("settings.logLevel")}
						>
							<select
								class="select w-full max-w-xs"
								id="client-settings-log-level"
								name={field().name}
								onChange={(event) =>
									field().handleChange(
										event.currentTarget.value as ClientLogLevel,
									)
								}
								value={field().state.value}
							>
								<For each={logLevelOptions}>
									{(option) => <option value={option}>{option}</option>}
								</For>
							</select>
						</Field>
					)}
				</form.Field>
				<Show when={displayedSaveError()}>
					{(errorMessage) => (
						<Notice tone={NoticeTone.Error}>{errorMessage()}</Notice>
					)}
				</Show>
				<form.Subscribe
					selector={(state) => ({
						isDirty: state.isDirty,
						isSubmitting: state.isSubmitting,
					})}
				>
					{(state) => (
						<div class="flex flex-wrap gap-2">
							<button
								class="btn btn-primary btn-sm"
								disabled={!state().isDirty || state().isSubmitting}
								type="submit"
							>
								{state().isSubmitting
									? t("common.saving")
									: t("settings.saveDeveloperSettings")}
							</button>
							<button
								class="btn btn-ghost btn-sm"
								disabled={!state().isDirty || state().isSubmitting}
								onClick={() => {
									setSaveError(null);
									props.onClearSettingsPersistenceError();
									form.reset(valuesFromDeveloperSettings(settings()));
								}}
								type="button"
							>
								{t("settings.resetDeveloperSettings")}
							</button>
						</div>
					)}
				</form.Subscribe>
			</SettingRow>
		</form>
	);
}
