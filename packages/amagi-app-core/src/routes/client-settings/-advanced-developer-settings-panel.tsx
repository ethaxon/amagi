import { Button } from "@ethaxon/amagi-app-core/components/ui/button";
import {
	Field,
	FieldContent,
	FieldLabel,
	FieldSet,
} from "@ethaxon/amagi-app-core/components/ui/field";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@ethaxon/amagi-app-core/components/ui/select";
import { useForm } from "@tanstack/react-form";
import { RotateCcw, Save } from "lucide-react";
import { useEffect, useState } from "react";
import { firstValueFrom, take } from "rxjs";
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

export function AdvancedDeveloperSettingsPanel({
	onClearSettingsPersistenceError,
	settingsPersistenceError,
}: {
	onClearSettingsPersistenceError: () => void;
	settingsPersistenceError: string | null;
}) {
	const settings = useAppCoreSettings();
	const settingsService = useAppCoreSettingsService();
	const [saveError, setSaveError] = useState<string | null>(null);
	const form = useForm({
		defaultValues: valuesFromDeveloperSettings(settings),
		onSubmit: async ({ value }) => {
			setSaveError(null);
			onClearSettingsPersistenceError();
			try {
				await settingsService.replaceSettings({
					...settings,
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
	});

	useEffect(
		function syncDeveloperSettingsFormFromSavedSettings() {
			if (form.state.isDirty) {
				return;
			}
			form.reset(valuesFromDeveloperSettings(settings));
		},
		[form, settings],
	);
	const displayedSaveError = saveError ?? settingsPersistenceError;

	return (
		<form
			className="space-y-3"
			onSubmit={(event) => {
				event.preventDefault();
				event.stopPropagation();
				void form.handleSubmit();
			}}
		>
			<section className="space-y-3" data-section="advanced-developer">
				<div className="space-y-1">
					<h3 className="font-semibold text-foreground text-sm">
						Developer settings
					</h3>
					<p className="text-muted-foreground text-xs">
						Trace and debug levels emit verbose runtime logs. Save developer
						settings to persist the change.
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
				{displayedSaveError ? (
					<p className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-2 text-destructive text-xs">
						{displayedSaveError}
					</p>
				) : null}
				<form.Subscribe
					selector={(state) => ({
						isDirty: state.isDirty,
						isSubmitting: state.isSubmitting,
					})}
				>
					{({ isDirty, isSubmitting }) => (
						<div className="flex flex-wrap gap-3">
							<Button disabled={!isDirty || isSubmitting} type="submit">
								<Save className="size-4" />
								{isSubmitting ? "Saving..." : "Save developer settings"}
							</Button>
							<Button
								disabled={!isDirty || isSubmitting}
								onClick={() => {
									setSaveError(null);
									onClearSettingsPersistenceError();
									form.reset(valuesFromDeveloperSettings(settings));
								}}
								type="button"
								variant="outline"
							>
								<RotateCcw className="size-4" />
								Reset developer settings
							</Button>
						</div>
					)}
				</form.Subscribe>
			</section>
		</form>
	);
}
