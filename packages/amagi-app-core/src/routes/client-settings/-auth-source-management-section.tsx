import { createForm } from "@ethaxon/amagi-app-core/infra/form";
import { RotateCcw, Save, Trash2, TriangleAlert } from "@lucide/solid";
import { firstValueFrom, take } from "rxjs";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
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

export function AuthSourceManagementSection(props: {
	onClearSettingsPersistenceError: () => void;
	settingsPersistenceError: string | null;
}) {
	const endpointSnapshot = useAppCoreEndpointSnapshot();
	const settings = useAppCoreSettings();
	const settingsService = useAppCoreSettingsService();
	const [saveError, setSaveError] = createSignal<string | null>(null);

	const metaReachable = createMemo(
		() => endpointSnapshot().connectionStatus === ConnectionStatus.Reachable,
	);
	const sources = createMemo(() =>
		(endpointSnapshot().meta?.oidcSources ?? []).map((entry) => ({
			displayName: entry.displayName,
			source: entry.source,
		})),
	);
	const staleSources = createMemo(() => {
		const snapshot = endpointSnapshot();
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
			class="space-y-3"
			onSubmit={(event) => {
				event.preventDefault();
				event.stopPropagation();
				void form.handleSubmit();
			}}
		>
			<section class="space-y-3" data-section="auth-source-management">
				<div class="space-y-1">
					<h3 class="font-semibold text-base-content text-sm">
						Auth source management
					</h3>
					<p class="text-base-content/70 text-xs">
						{metaReachable()
							? "Enable the sources returned by the server. At least one must remain enabled. Disabling a source clears its local token-set state on the next auth-source save."
							: "Check the server connection to manage auth sources."}
					</p>
				</div>
				<Show when={staleSources().length > 0}>
					<form.Field name="enabledAuthSources">
						{(field) => (
							<div
								class="space-y-2 rounded-box border border-warning/40 bg-warning/10 px-4 py-3 text-xs"
								data-section="stale-auth-sources"
							>
								<div class="flex items-start gap-2">
									<TriangleAlert
										aria-hidden="true"
										class="mt-0.5 size-4 shrink-0 text-warning"
									/>
									<div class="space-y-1">
										<p class="font-medium text-base-content">
											Stale enabled sources
										</p>
										<p class="text-base-content/70">
											These sources are still enabled locally but were removed
											from the server. Save auth sources after cleanup.
										</p>
									</div>
								</div>
								<ul class="space-y-1">
									<For each={staleSources()}>
										{(source) => (
											<li class="flex items-center justify-between gap-2 rounded-box border border-warning/30 bg-base-100/80 px-3 py-1.5">
												<span class="truncate font-mono text-base-content">
													{source}
												</span>
												<button
													class="btn btn-ghost btn-xs"
													onClick={() => {
														field().handleChange(
															field().state.value.filter(
																(entry) => entry !== source,
															),
														);
													}}
													type="button"
												>
													<Trash2 class="size-4" />
													Remove
												</button>
											</li>
										)}
									</For>
								</ul>
							</div>
						)}
					</form.Field>
				</Show>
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
							class="space-y-2"
							disabled={!metaReachable()}
						>
							<Show
								fallback={
									<p class="rounded-box border border-dashed border-base-300 px-4 py-3 text-base-content/70 text-sm">
										No auth source has been returned by the server yet. Save
										auth sources after checking the connection to load source
										metadata.
									</p>
								}
								when={sources().length > 0}
							>
								<For each={sources()}>
									{(source) => {
										const enabled = createMemo(() =>
											field().state.value.includes(source.source),
										);
										return (
											<div class="flex items-start gap-3 rounded-box border border-base-300 px-3 py-2">
												<input
													aria-label={`Enable ${source.displayName}`}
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
												<div class="space-y-0.5">
													<label
														class="block cursor-pointer font-medium text-sm"
														for={`auth-source-enabled-${source.source}`}
													>
														{source.displayName}
													</label>
													<p class="text-base-content/60 text-xs">
														Source key: {source.source}
													</p>
												</div>
											</div>
										);
									}}
								</For>
							</Show>
							<Show when={field().state.meta.errors.length > 0}>
								<p class="text-error text-xs">
									{field().state.meta.errors.join(", ")}
								</p>
							</Show>
						</fieldset>
					)}
				</form.Field>
				<Show when={displayedSaveError()}>
					{(errorMessage) => (
						<p class="alert alert-error alert-soft py-2 text-xs">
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
									!metaReachable() ||
									!state().canSubmit ||
									!state().isDirty ||
									state().isSubmitting
								}
								type="submit"
							>
								<Save class="size-4" />
								{state().isSubmitting ? "Saving..." : "Save auth sources"}
							</button>
							<button
								class="btn btn-outline btn-sm"
								disabled={!state().isDirty || state().isSubmitting}
								onClick={() => {
									setSaveError(null);
									props.onClearSettingsPersistenceError();
									form.reset(valuesFromAuthSourcesSettings(settings()));
								}}
								type="button"
							>
								<RotateCcw class="size-4" />
								Reset auth sources
							</button>
						</div>
					)}
				</form.Subscribe>
			</section>
		</form>
	);
}
