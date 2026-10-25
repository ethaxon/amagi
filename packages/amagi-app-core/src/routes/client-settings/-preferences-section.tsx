import { QueryClientContext } from "@tanstack/solid-query";
import { createEffect, useContext } from "solid-js";
import { toast } from "solid-sonner";
import { apiSpokesQueryKey, apiSyncPeersQueryKey } from "../../api-client";
import { useAppServices } from "../../app";
import { ClientDensity, ClientTheme } from "../../appearance";

import { Field } from "../../components/ui/field";
import { SegmentedControl } from "../../components/ui/segmented-control";
import { SettingRow } from "../../components/ui/setting-row";
import { createForm } from "../../form";
import { useI18n } from "../../i18n";
import { ClientLocale, clientLocales, languageNames } from "../../i18n/locale";
import type { ClientPreferences } from "../../settings";
import { SPOKE_ALIAS_LIMIT } from "../../spoke/preferences";

export const themeLabels = {
	[ClientTheme.System]: "preferences.themeSystem",
	[ClientTheme.Light]: "preferences.themeLight",
	[ClientTheme.Dark]: "preferences.themeDark",
} as const;

export const densityLabels = {
	[ClientDensity.Comfortable]: "preferences.densityComfortable",
	[ClientDensity.Compact]: "preferences.densityCompact",
} as const;

const themeOrder = [
	ClientTheme.System,
	ClientTheme.Light,
	ClientTheme.Dark,
] as const;
const densityOrder = [
	ClientDensity.Comfortable,
	ClientDensity.Compact,
] as const;

export function PreferencesSection(props: {
	suggestedSpokeName?: string | undefined;
}) {
	const { t } = useI18n();
	const queryClientAccessor = useContext(QueryClientContext);
	const {
		currentSettings: settings,
		settings: settingsService,
		auth: authService,
	} = useAppServices();

	const update = (patch: Partial<ClientPreferences>) =>
		void settingsService.updateSettings((current) => ({
			...current,
			...patch,
		}));

	const form = createForm<Pick<ClientPreferences, "spokeAlias">>(() => ({
		defaultValues: { spokeAlias: settings().spokeAlias },
		onSubmit: async ({ value }) => {
			await settingsService.updateSettings((current) => ({
				...current,
				spokeAlias: value.spokeAlias,
			}));
			const currentSettings = await settingsService.whenSettingsReady();
			// Settings trim it.
			form.reset({
				spokeAlias: currentSettings.spokeAlias,
			});
			try {
				await authService.publishSpokeAlias(currentSettings.spokeAlias);
				// A bound peer may inherit its display name from the spoke.
				const cache = queryClientAccessor?.();
				await Promise.all(
					[
						apiSpokesQueryKey(currentSettings),
						apiSyncPeersQueryKey(currentSettings),
					].map((queryKey) => cache?.invalidateQueries({ queryKey })),
				);
			} catch (error) {
				toast.error(String(error));
				return;
			}
			toast.success(t("preferences.spokeAliasSaved"));
		},
	}));

	createEffect(
		() => settings().spokeAlias,
		(spokeAlias) => {
			if (!form.state.isDirty) {
				form.reset({ spokeAlias });
			}
		},
		{ defer: true },
	);

	return (
		<>
			<SettingRow
				description={t("preferences.appearanceHint")}
				section="preferences-appearance"
				title={t("preferences.appearance")}
			>
				<SegmentedControl
					legend={t("preferences.language")}
					name="client-settings-locale"
					onChange={(locale) => update({ locale })}
					options={clientLocales.map((value) => ({
						value,
						label:
							value === ClientLocale.System
								? t("preferences.languageSystem")
								: languageNames[value],
					}))}
					showLegend
					value={settings().locale}
				/>
				<SegmentedControl
					legend={t("preferences.theme")}
					name="client-settings-theme"
					onChange={(theme) => update({ theme })}
					options={themeOrder.map((value) => ({
						value,
						label: t(themeLabels[value]),
					}))}
					showLegend
					value={settings().theme}
				/>
				<SegmentedControl
					legend={t("preferences.density")}
					name="client-settings-density"
					onChange={(density) => update({ density })}
					options={densityOrder.map((value) => ({
						value,
						label: t(densityLabels[value]),
					}))}
					showLegend
					value={settings().density}
				/>
			</SettingRow>
			<form
				onSubmit={(event) => {
					event.preventDefault();
					event.stopPropagation();
					void form.handleSubmit();
				}}
			>
				<SettingRow
					description={t("preferences.spokeAliasHint")}
					section="preferences-spoke-alias"
					title={t("preferences.spokeAlias")}
				>
					<form.Field name="spokeAlias">
						{(field) => (
							<Field
								for="client-settings-spoke-alias"
								hint={t("preferences.spokeAliasFieldHint")}
								label={t("preferences.spokeAlias")}
							>
								<input
									aria-describedby="client-settings-spoke-alias-hint"
									autocomplete="off"
									class="input w-full max-w-md"
									id="client-settings-spoke-alias"
									maxlength={SPOKE_ALIAS_LIMIT}
									name={field().name}
									onInput={(event) =>
										field().handleChange(event.currentTarget.value)
									}
									placeholder={props.suggestedSpokeName ?? "Amagi"}
									type="text"
									value={field().state.value}
								/>
							</Field>
						)}
					</form.Field>
					<form.Subscribe
						selector={(state) => ({
							isDirty: state.isDirty,
							isSubmitting: state.isSubmitting,
						})}
					>
						{(state) => (
							<div class="flex flex-wrap gap-2">
								<button
									class="btn btn-tint btn-sm"
									disabled={!state().isDirty || state().isSubmitting}
									type="submit"
								>
									{t("preferences.saveSpokeAlias")}
								</button>
							</div>
						)}
					</form.Subscribe>
				</SettingRow>
			</form>
		</>
	);
}
