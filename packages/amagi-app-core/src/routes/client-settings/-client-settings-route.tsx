import ChevronRight from "@lucide/solid/icons/chevron-right";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, onSettled, Show } from "solid-js";
import { toast } from "solid-sonner";
import { useAppServices } from "../../app";
import { Page } from "../../components/ui/page";
import { type Translate, useI18n } from "../../i18n";
import { ClientLocale, languageNames } from "../../i18n/locale";
import { useObservable } from "../../rxjs/use-observable";
import type { ConnectionStatus } from "../../server-connection";
import { isReachableConnectionSnapshot } from "../../server-connection";
import { connectionStatusLabel } from "../../server-connection/status-labels";
import type { ClientSettings } from "../../settings";
import { AdvancedDeveloperSettingsPanel } from "./-advanced-developer-settings-panel";
import { AuthSourceManagementSection } from "./-auth-source-management-section";
import { BookmarkletSection } from "./-bookmarklet-section";
import {
	densityLabels,
	PreferencesSection,
	themeLabels,
} from "./-preferences-section";
import { ServerApiSettingsSection } from "./-server-api-settings-section";
import { SessionManagementSection } from "./-session-management-section";

export function ClientSettingsRouteComponent() {
	const { t } = useI18n();
	const {
		hostConfig,
		auth: authService,
		settings: settingsService,
		currentSettings: settings,
		connectionSnapshot,
	} = useAppServices();

	const sessions = useObservable(authService.sessions$);
	const [settingsPersistenceError, setSettingsPersistenceError] = createSignal<
		string | null
	>(null);

	onSettled(() => {
		const subscription = settingsService.persistenceFailures$.subscribe(
			({ error: persistenceError }) => {
				setSettingsPersistenceError(
					persistenceError instanceof Error
						? persistenceError.message
						: String(persistenceError),
				);
			},
		);
		return () => {
			subscription.unsubscribe();
		};
	});

	const metaReachable = createMemo(() =>
		isReachableConnectionSnapshot(connectionSnapshot()),
	);

	const suggestedSpokeName = createMemo(() => {
		const snapshot = connectionSnapshot();
		return isReachableConnectionSnapshot(snapshot)
			? snapshot.meta.suggestedSpokeName
			: undefined;
	});

	const oidcSources = createMemo(() => {
		const snapshot = connectionSnapshot();
		return isReachableConnectionSnapshot(snapshot)
			? snapshot.meta.oidcSources
			: [];
	});

	const preferenceSummary = createMemo(() => {
		const locale = settings().locale;
		return t("preferences.summary", {
			language:
				locale === ClientLocale.System
					? t("preferences.languageSystem")
					: languageNames[locale],
			theme: t(themeLabels[settings().theme]),
			density: t(densityLabels[settings().density]),
		});
	});

	const clearSettingsPersistenceError = () => {
		setSettingsPersistenceError(null);
	};

	return (
		<Page title={t("common.clientSettings")}>
			<div class="max-w-4xl px-4 pb-12 @min-[40rem]/page:px-6">
				<SettingsGroup
					open
					summary={summarizeBasic(
						settings(),
						connectionSnapshot().connectionStatus,
						metaReachable(),
						t,
					)}
					title={t("settings.basicConfiguration")}
				>
					<ServerApiSettingsSection
						onClearSettingsPersistenceError={clearSettingsPersistenceError}
						settingsPersistenceError={settingsPersistenceError()}
					/>
					<SessionManagementSection
						suggestedSpokeName={suggestedSpokeName()}
						spokeAlias={settings().spokeAlias}
						clientAppLabel={t(hostConfig.clientAppLabel)}
						enabledAuthSources={settings().enabledAuthSources}
						sessions={sessions()}
						metaReachable={metaReachable()}
						oidcSources={oidcSources()}
						onLogin={(source) => {
							void authService.login(source).catch((error: unknown) => {
								toast.error(t("spokes.signInFailed"), {
									description:
										error instanceof Error ? error.message : String(error),
								});
							});
						}}
						onLogout={(source) => {
							void authService.logout(source);
						}}
						onSelectSource={(source) => {
							void settingsService.selectAuthSource(source);
						}}
						selectedSource={settings().selectedAuthSource}
					/>
					<AuthSourceManagementSection
						onClearSettingsPersistenceError={clearSettingsPersistenceError}
						settingsPersistenceError={settingsPersistenceError()}
					/>
				</SettingsGroup>
				<SettingsGroup
					open
					summary={preferenceSummary()}
					title={t("preferences.title")}
				>
					<PreferencesSection suggestedSpokeName={suggestedSpokeName()} />
				</SettingsGroup>
				<Show when={hostConfig.captureUrl}>
					{(captureUrl) => (
						<SettingsGroup
							summary={t("settings.saveFromAnyPageBookmarklet")}
							title={t("settings.quickCapture")}
						>
							<BookmarkletSection captureUrl={captureUrl()} />
						</SettingsGroup>
					)}
				</Show>
				<SettingsGroup
					summary={t("settings.logLevelLevel", { level: settings().logLevel })}
					title={t("settings.advancedSettings")}
				>
					<AdvancedDeveloperSettingsPanel
						onClearSettingsPersistenceError={clearSettingsPersistenceError}
						settingsPersistenceError={settingsPersistenceError()}
					/>
				</SettingsGroup>
			</div>
		</Page>
	);
}

function SettingsGroup(props: {
	title: string;
	summary: string;
	open?: boolean;
	children?: JSX.Element;
}) {
	return (
		<details class="group mt-5" open={props.open}>
			<summary class="row -mx-2 list-none gap-2.5 px-2 py-1.5">
				<ChevronRight
					aria-hidden="true"
					class="muted size-4 flex-none transition-transform duration-150 group-open:rotate-90"
				/>
				<span class="min-w-0 flex-1 @min-[40rem]/page:flex @min-[40rem]/page:items-baseline @min-[40rem]/page:gap-4">
					<span class="section-title block">{props.title}</span>
					<span class="muted block min-w-0 break-words text-[0.8125rem]">
						{props.summary}
					</span>
				</span>
			</summary>
			<div class="setting-group pt-3 pb-4 @min-[40rem]/page:pl-[1.625rem]">
				{props.children}
			</div>
		</details>
	);
}

function summarizeBasic(
	settings: ClientSettings,
	connectionStatus: ConnectionStatus,
	metaReachable: boolean,
	t: Translate,
): string {
	const url = settings.apiBaseUrl.trim() || t("settings.notConfigured");
	const sourceCount = settings.enabledAuthSources.length;
	const status = metaReachable
		? t("settings.serverReachable")
		: t(connectionStatusLabel(connectionStatus)).toLowerCase();
	return t("settings.urlStatusCountEnabledSource", {
		url,
		status,
		count: sourceCount,
	});
}
