import {
	Accordion,
	AccordionContent,
	AccordionItem,
	AccordionTrigger,
} from "@ethaxon/amagi-app-core/components/ui/accordion";
import { Separator } from "@ethaxon/amagi-app-core/components/ui/separator";
import {
	useAppCoreAuthService,
	useAppCoreAuthSessions,
	useAppCoreSelectedAuthSession,
} from "@ethaxon/amagi-app-core/infra/auth";
import {
	ConnectionStatus,
	useAppCoreEndpointSnapshot,
} from "@ethaxon/amagi-app-core/infra/endpoints";
import {
	type ClientSettingsV1,
	useAppCoreSettings,
	useAppCoreSettingsService,
} from "@ethaxon/amagi-app-core/infra/settings";
import { useEffect, useState } from "react";
import { connectionStatusLabel } from "../../infra/app";
import type { SettingsService } from "../../infra/settings";
import { AdvancedDeveloperSettingsPanel } from "./-advanced-developer-settings-panel";
import { AuthSourceManagementSection } from "./-auth-source-management-section";
import { ServerApiSettingsSection } from "./-server-api-settings-section";
import { SessionManagementSection } from "./-session-management-section";

export function ClientSettingsRouteComponent() {
	const authService = useAppCoreAuthService();
	const sessions = useAppCoreAuthSessions();
	const settingsService = useAppCoreSettingsService();
	const settings = useAppCoreSettings();
	const endpointSnapshot = useAppCoreEndpointSnapshot();
	const metaReachable =
		endpointSnapshot.connectionStatus === ConnectionStatus.Reachable;
	const selectedSession = useAppCoreSelectedAuthSession();
	const {
		clearError: clearSettingsPersistenceError,
		error: settingsPersistenceError,
	} = useSettingsPersistenceError(settingsService);

	return (
		<div className="space-y-6">
			<header className="space-y-2">
				<p className="font-medium text-[0.72rem] tracking-[0.24em] text-primary uppercase">
					Client Settings
				</p>
				<h1 className="font-heading text-2xl tracking-tight sm:text-3xl">
					Configure the local client
				</h1>
				<p className="max-w-2xl text-muted-foreground text-sm">
					Hosts persist values and bind adapters. This shared page is the only
					place that edits API endpoint, enabled auth sources, the current
					session, and developer flags.
				</p>
			</header>
			<Accordion className="space-y-4" defaultValue={["basic"]} type="multiple">
				<AccordionItem
					className="rounded-xl border border-border/70 bg-card px-4"
					value="basic"
				>
					<AccordionTrigger className="text-base font-semibold">
						<div className="space-y-1 pr-4">
							<span className="block text-base font-semibold text-foreground">
								Basic configuration
							</span>
							<span className="block font-normal text-muted-foreground text-xs">
								{summarizeBasic(
									settings,
									endpointSnapshot.connectionStatus,
									metaReachable,
								)}
							</span>
						</div>
					</AccordionTrigger>
					<AccordionContent className="space-y-6 pt-2">
						<ServerApiSettingsSection
							onClearSettingsPersistenceError={clearSettingsPersistenceError}
							settingsPersistenceError={settingsPersistenceError}
						/>
						<Separator />
						<SessionManagementSection
							authSessions={sessions}
							enabledAuthSources={settings.enabledAuthSources}
							metaReachable={metaReachable}
							onLogin={(source) => {
								void authService.login(source);
							}}
							onLogout={(source) => {
								void authService.logout(source);
							}}
							onSelectSource={(source) => {
								void settingsService.selectAuthSource(source);
							}}
							selectedSession={selectedSession}
							selectedSource={settings.selectedAuthSource}
						/>
						<Separator />
						<AuthSourceManagementSection
							onClearSettingsPersistenceError={clearSettingsPersistenceError}
							settingsPersistenceError={settingsPersistenceError}
						/>
					</AccordionContent>
				</AccordionItem>
				<AccordionItem
					className="rounded-xl border border-border/70 bg-card px-4"
					value="advanced"
				>
					<AccordionTrigger className="text-base font-semibold">
						<div className="space-y-1 pr-4">
							<span className="block text-base font-semibold text-foreground">
								Advanced settings
							</span>
							<span className="block font-normal text-muted-foreground text-xs">
								Developer-only flags. Current log level: {settings.logLevel}.
							</span>
						</div>
					</AccordionTrigger>
					<AccordionContent className="space-y-4 pt-2">
						<AdvancedDeveloperSettingsPanel
							onClearSettingsPersistenceError={clearSettingsPersistenceError}
							settingsPersistenceError={settingsPersistenceError}
						/>
					</AccordionContent>
				</AccordionItem>
			</Accordion>
		</div>
	);
}

function useSettingsPersistenceError(settingsService: SettingsService) {
	const [error, setError] = useState<string | null>(null);

	useEffect(
		function subscribeToSettingsPersistenceFailures() {
			const subscription = settingsService.persistenceFailures$.subscribe(
				({ error: persistenceError }) => {
					setError(
						persistenceError instanceof Error
							? persistenceError.message
							: String(persistenceError),
					);
				},
			);

			return function unsubscribeSettingsPersistenceFailures() {
				subscription.unsubscribe();
			};
		},
		[settingsService],
	);

	return {
		clearError: () => {
			setError(null);
		},
		error,
	};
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
