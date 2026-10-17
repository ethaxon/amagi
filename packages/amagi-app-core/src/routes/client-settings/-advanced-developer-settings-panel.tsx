import { createForm } from "@ethaxon/amagi-app-core/infra/form";
import { RotateCcw, Save } from "@lucide/solid";
import { firstValueFrom, take } from "rxjs";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import {
	ClientLogLevel,
	type ClientSettingsV1,
	useAppCoreSettings,
	useAppCoreSettingsService,
} from "../../infra/settings";

const logLevelOptions = [
	ClientLogLevel.Error,
	ClientLogLevel.Warn,
	ClientLogLevel.Info,
	ClientLogLevel.Debug,
	ClientLogLevel.Trace,
] as const;

type DeveloperSettingsFormValues = {
	logLevel: ClientSettingsV1["logLevel"];
};

function valuesFromDeveloperSettings(
	settings: ClientSettingsV1,
): DeveloperSettingsFormValues {
	return {
		logLevel: settings.logLevel,
	};
}

export function AdvancedDeveloperSettingsPanel(props: {
	onClearSettingsPersistenceError: () => void;
	settingsPersistenceError: string | null;
}) {
	const settings = useAppCoreSettings();
	const settingsService = useAppCoreSettingsService();
	const [saveError, setSaveError] = createSignal<string | null>(null);

	const form = createForm<DeveloperSettingsFormValues>(() => ({
		defaultValues: valuesFromDeveloperSettings(settings()),
		onSubmit: async ({ value }) => {
			setSaveError(null);
			props.onClearSettingsPersistenceError();
			try {
				await settingsService.replaceSettings({
					...settings(),
					logLevel: value.logLevel,
				});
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
			class="space-y-3"
			onSubmit={(event) => {
				event.preventDefault();
				event.stopPropagation();
				void form.handleSubmit();
			}}
		>
			<section class="space-y-3" data-section="advanced-developer">
				<div class="space-y-1">
					<h3 class="font-semibold text-base-content text-sm">
						Developer settings
					</h3>
					<p class="text-base-content/70 text-xs">
						Trace and debug levels emit verbose diagnostic logs. Save developer
						settings to persist the change.
					</p>
				</div>
				<fieldset class="fieldset gap-2">
					<form.Field name="logLevel">
						{(field) => (
							<div class="space-y-1.5">
								<label
									class="label font-medium text-sm"
									for="client-settings-log-level"
								>
									Log level
								</label>
								<select
									class="select select-bordered w-full max-w-xs"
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
							</div>
						)}
					</form.Field>
				</fieldset>
				<Show when={displayedSaveError()}>
					{(errorMessage) => (
						<p class="alert alert-error alert-soft py-2 text-xs">
							{errorMessage()}
						</p>
					)}
				</Show>
				<form.Subscribe
					selector={(state) => ({
						isDirty: state.isDirty,
						isSubmitting: state.isSubmitting,
					})}
				>
					{(state) => (
						<div class="flex flex-wrap gap-3">
							<button
								class="btn btn-primary btn-sm"
								disabled={!state().isDirty || state().isSubmitting}
								type="submit"
							>
								<Save class="size-4" />
								{state().isSubmitting ? "Saving..." : "Save developer settings"}
							</button>
							<button
								class="btn btn-outline btn-sm"
								disabled={!state().isDirty || state().isSubmitting}
								onClick={() => {
									setSaveError(null);
									props.onClearSettingsPersistenceError();
									form.reset(valuesFromDeveloperSettings(settings()));
								}}
								type="button"
							>
								<RotateCcw class="size-4" />
								Reset developer settings
							</button>
						</div>
					)}
				</form.Subscribe>
			</section>
		</form>
	);
}
