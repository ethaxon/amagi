import { Button } from "@ethaxon/amagi-app-core/components/ui/button";
import { Checkbox } from "@ethaxon/amagi-app-core/components/ui/checkbox";
import {
	Field,
	FieldContent,
	FieldDescription,
	FieldLabel,
} from "@ethaxon/amagi-app-core/components/ui/field";
import { useForm } from "@tanstack/react-form";
import { RotateCcw, Save, Trash2, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { firstValueFrom, take } from "rxjs";
import {
	ConnectionStatus,
	useAppCoreEndpointSnapshot,
} from "../../infra/endpoints";
import {
	type ClientSettingsV1,
	useAppCoreSettings,
	useAppCoreSettingsService,
} from "../../infra/settings";

type AuthSourcesFormValues = {
	enabledAuthSources: string[];
};

function valuesFromAuthSourcesSettings(
	settings: ClientSettingsV1,
): AuthSourcesFormValues {
	return {
		enabledAuthSources: [...settings.enabledAuthSources],
	};
}

export function AuthSourceManagementSection({
	onClearSettingsPersistenceError,
	settingsPersistenceError,
}: {
	onClearSettingsPersistenceError: () => void;
	settingsPersistenceError: string | null;
}) {
	const endpointSnapshot = useAppCoreEndpointSnapshot();
	const settings = useAppCoreSettings();
	const settingsService = useAppCoreSettingsService();
	const [saveError, setSaveError] = useState<string | null>(null);
	const metaReachable =
		endpointSnapshot.connectionStatus === ConnectionStatus.Reachable;
	const sources = (endpointSnapshot.meta?.oidcSources ?? []).map((entry) => ({
		displayName: entry.displayName,
		source: entry.source,
	}));
	const staleSources =
		metaReachable && endpointSnapshot.meta !== null
			? settings.enabledAuthSources.filter(
					(source) =>
						!endpointSnapshot.meta?.oidcSources.some(
							(entry) => entry.source === source,
						),
				)
			: [];
	const form = useForm({
		defaultValues: valuesFromAuthSourcesSettings(settings),
		onSubmit: async ({ value }) => {
			setSaveError(null);
			onClearSettingsPersistenceError();
			try {
				const enabled = value.enabledAuthSources;
				const selected =
					settings.selectedAuthSource &&
					enabled.includes(settings.selectedAuthSource)
						? settings.selectedAuthSource
						: (enabled[0] ?? null);
				await settingsService.replaceSettings({
					...settings,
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
	});

	useEffect(
		function syncAuthSourcesFormFromSavedSettings() {
			if (form.state.isDirty) {
				return;
			}
			form.reset(valuesFromAuthSourcesSettings(settings));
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
			<section className="space-y-3" data-section="auth-source-management">
				<div className="space-y-1">
					<h3 className="font-semibold text-foreground text-sm">
						Auth source management
					</h3>
					<p className="text-muted-foreground text-xs">
						{metaReachable
							? "Enable the sources returned by the server. At least one must remain enabled. Disabling a source clears its local token-set state on the next auth-source save."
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
											from the server. Save auth sources after cleanup.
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
														field.state.value.filter(
															(entry) => entry !== source,
														),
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
									No auth source has been returned by the server yet. Save auth
									sources after checking the connection to load source metadata.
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
														field.handleChange(
															field.state.value.filter(
																(entry) => entry !== source.source,
															),
														);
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
				{displayedSaveError ? (
					<p className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-2 text-destructive text-xs">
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
									!metaReachable || !canSubmit || !isDirty || isSubmitting
								}
								type="submit"
							>
								<Save className="size-4" />
								{isSubmitting ? "Saving..." : "Save auth sources"}
							</Button>
							<Button
								disabled={!isDirty || isSubmitting}
								onClick={() => {
									setSaveError(null);
									onClearSettingsPersistenceError();
									form.reset(valuesFromAuthSourcesSettings(settings));
								}}
								type="button"
								variant="outline"
							>
								<RotateCcw className="size-4" />
								Reset auth sources
							</Button>
						</div>
					)}
				</form.Subscribe>
			</section>
		</form>
	);
}
