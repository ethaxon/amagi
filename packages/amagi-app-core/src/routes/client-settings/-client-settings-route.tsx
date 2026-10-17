import {
	useAppCoreAuthService,
	useAppCoreEnabledAuthClients,
	useAppCoreSelectedAuthClient,
} from "@ethaxon/amagi-app-core/infra/auth";
import type { ConnectionStatus } from "@ethaxon/amagi-app-core/infra/endpoints";
import {
	isReachableEndpointsSnapshot,
	useAppCoreEndpointSnapshot,
} from "@ethaxon/amagi-app-core/infra/endpoints";
import {
	type ClientSettingsV1,
	useAppCoreSettings,
	useAppCoreSettingsService,
} from "@ethaxon/amagi-app-core/infra/settings";
import { createMemo, createSignal, onSettled } from "solid-js";
import { connectionStatusLabel } from "../../infra/app";
import { AdvancedDeveloperSettingsPanel } from "./-advanced-developer-settings-panel";
import { AuthSourceManagementSection } from "./-auth-source-management-section";
import { ServerApiSettingsSection } from "./-server-api-settings-section";
import { SessionManagementSection } from "./-session-management-section";

export function ClientSettingsRouteComponent() {
	const authService = useAppCoreAuthService();
	const enabledClients = useAppCoreEnabledAuthClients();
	const settingsService = useAppCoreSettingsService();
	const settings = useAppCoreSettings();
	const endpointSnapshot = useAppCoreEndpointSnapshot();
	const selectedClient = useAppCoreSelectedAuthClient();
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
		isReachableEndpointsSnapshot(endpointSnapshot()),
	);

	const oidcSources = createMemo(() => {
		const snapshot = endpointSnapshot();
		return isReachableEndpointsSnapshot(snapshot)
			? snapshot.meta.oidcSources
			: [];
	});

	const clearSettingsPersistenceError = () => {
		setSettingsPersistenceError(null);
	};

	return (
		<div class="space-y-6">
			<header class="space-y-2">
				<p class="font-medium text-[0.72rem] tracking-[0.24em] text-primary uppercase">
					Client Settings
				</p>
				<h1 class="font-heading font-semibold text-2xl tracking-tight sm:text-3xl">
					Configure the local client
				</h1>
				<p class="max-w-2xl text-base-content/70 text-sm">
					Hosts persist values and bind adapters. This shared page is the only
					place that edits API endpoint, enabled auth sources, the current
					session, and developer flags.
				</p>
			</header>
			<div class="space-y-4">
				<details
					class="collapse collapse-arrow border border-base-300 bg-base-100 shadow-xs"
					open
				>
					<summary class="collapse-title font-semibold text-base">
						<div class="space-y-1 pr-4">
							<span class="block font-semibold text-base text-base-content">
								Basic configuration
							</span>
							<span class="block font-normal text-base-content/70 text-xs">
								{summarizeBasic(
									settings(),
									endpointSnapshot().connectionStatus,
									metaReachable(),
								)}
							</span>
						</div>
					</summary>
					<div class="collapse-content space-y-6 pt-2">
						<ServerApiSettingsSection
							onClearSettingsPersistenceError={clearSettingsPersistenceError}
							settingsPersistenceError={settingsPersistenceError()}
						/>
						<div class="divider my-0" />
						<SessionManagementSection
							enabledAuthSources={settings().enabledAuthSources}
							enabledClients={enabledClients()}
							metaReachable={metaReachable()}
							oidcSources={oidcSources()}
							onLogin={(source) => {
								void authService.login(source);
							}}
							onLogout={(source) => {
								void authService.logout(source);
							}}
							onSelectSource={(source) => {
								void settingsService.selectAuthSource(source);
							}}
							selectedClient={selectedClient()}
							selectedSource={settings().selectedAuthSource}
						/>
						<div class="divider my-0" />
						<AuthSourceManagementSection
							onClearSettingsPersistenceError={clearSettingsPersistenceError}
							settingsPersistenceError={settingsPersistenceError()}
						/>
					</div>
				</details>
				<details class="collapse collapse-arrow border border-base-300 bg-base-100 shadow-xs">
					<summary class="collapse-title font-semibold text-base">
						<div class="space-y-1 pr-4">
							<span class="block font-semibold text-base text-base-content">
								Advanced settings
							</span>
							<span class="block font-normal text-base-content/70 text-xs">
								Developer-only flags. Current log level: {settings().logLevel}.
							</span>
						</div>
					</summary>
					<div class="collapse-content space-y-4 pt-2">
						<AdvancedDeveloperSettingsPanel
							onClearSettingsPersistenceError={clearSettingsPersistenceError}
							settingsPersistenceError={settingsPersistenceError()}
						/>
					</div>
				</details>
			</div>
		</div>
	);
}

function summarizeBasic(
	settings: ClientSettingsV1,
	connectionStatus: ConnectionStatus,
	metaReachable: boolean,
): string {
	const url = settings.apiBaseUrl.trim() || "Not configured";
	const sourceCount = settings.enabledAuthSources.length;
	const status = metaReachable
		? "server reachable"
		: connectionStatusLabel(connectionStatus).toLowerCase();
	return `${url} - ${sourceCount} enabled source${sourceCount === 1 ? "" : "s"} - ${status}`;
}
