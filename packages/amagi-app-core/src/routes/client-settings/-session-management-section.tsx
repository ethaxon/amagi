import KeyRound from "@lucide/solid/icons/key-round";
import { createMemo, createSignal, For, Show } from "solid-js";
import { type AuthSessionState, emptyAuthSession } from "../../auth/session";
import { ConfirmDialog } from "../../components/ui/dialog";
import { IconTile, IconTileTone } from "../../components/ui/icon-tile";
import { SettingRow } from "../../components/ui/setting-row";
import { useI18n } from "../../i18n";
export function SessionManagementSection(props: {
	sessions: Record<string, AuthSessionState>;
	clientAppLabel: string;
	suggestedSpokeName?: string | undefined;
	spokeAlias?: string | undefined;
	enabledAuthSources: string[];
	metaReachable: boolean;
	oidcSources: Array<{ source: string; displayName: string }>;
	onLogin: (source: string) => void;
	onLogout: (source: string) => void;
	onSelectSource: (source: string) => void;

	selectedSource: string | null;
}) {
	const { t } = useI18n();
	const [loggingOut, setLoggingOut] = createSignal<string | null>(null);
	const displayNameBySource = createMemo(
		() =>
			new Map(
				props.oidcSources.map((source) => [source.source, source.displayName]),
			),
	);
	const selectedClientState = createMemo(
		() =>
			(props.selectedSource && props.sessions[props.selectedSource]) ||
			emptyAuthSession,
	);

	const selectedDisplayName = createMemo(
		() =>
			(props.selectedSource
				? displayNameBySource().get(props.selectedSource)
				: null) ?? props.selectedSource,
	);

	return (
		<SettingRow
			description={
				props.metaReachable
					? t("settings.switchActiveSessionSignOr")
					: t("settings.checkServerConnectionEnableSession")
			}
			section="session-management"
			title={t("settings.sessionManagement")}
		>
			<div>
				<p class="field-label">{t("settings.currentSession")}</p>
				<p class="break-words">
					{selectedClientState().isAuthenticated
						? `${selectedDisplayName() ?? t("settings.selectedSource")} (${props.selectedSource})${
								selectedClientState().subject
									? t("settings.subjectSubject", {
											subject: selectedClientState().subject ?? "",
										})
									: ""
							}`
						: t("settings.noCurrentSelectedSession")}
				</p>
				<Show when={selectedClientState().isAuthenticated}>
					<p class="muted">
						{[props.spokeAlias, props.clientAppLabel, props.suggestedSpokeName]
							.filter(Boolean)
							.join(" · ")}
					</p>
				</Show>
				<Show when={selectedClientState().error}>
					{(error) => <p class="mt-1 text-error">{error()}</p>}
				</Show>
			</div>
			<fieldset
				aria-label={t("settings.sessionSwitcher")}
				class="min-w-0"
				disabled={!props.metaReachable}
			>
				<Show
					fallback={
						<p class="muted">{t("settings.noSourceEnabledYetEnable")}</p>
					}
					when={props.enabledAuthSources.length > 0}
				>
					<For each={props.enabledAuthSources}>
						{(source) => (
							<SessionSourceRow
								session={props.sessions[source] ?? emptyAuthSession}
								displayName={displayNameBySource().get(source) ?? source}
								isSelected={source === props.selectedSource}
								metaReachable={props.metaReachable}
								onLogin={props.onLogin}
								onLogout={setLoggingOut}
								onSelectSource={props.onSelectSource}
								source={source}
							/>
						)}
					</For>
				</Show>
			</fieldset>
			<ConfirmDialog
				confirmLabel={t("settings.logOut")}
				onCancel={() => setLoggingOut(null)}
				onConfirm={() => {
					const source = loggingOut();
					setLoggingOut(null);
					if (source) {
						props.onLogout(source);
					}
				}}
				open={loggingOut() !== null}
				title={t("settings.logOutOfThisSource")}
			>
				{t("settings.sourceSignedOutOnClient", {
					source:
						displayNameBySource().get(loggingOut() ?? "") ?? loggingOut() ?? "",
				})}
			</ConfirmDialog>
		</SettingRow>
	);
}

function SessionSourceRow(props: {
	session: AuthSessionState;
	displayName: string;
	isSelected: boolean;
	metaReachable: boolean;
	onLogin: (source: string) => void;
	onLogout: (source: string) => void;
	onSelectSource: (source: string) => void;
	source: string;
}) {
	const { t } = useI18n();

	return (
		<div class="flex flex-wrap items-center justify-between gap-3 py-2">
			<IconTile
				tone={
					props.session.isAuthenticated
						? IconTileTone.Seafoam
						: IconTileTone.Neutral
				}
			>
				<KeyRound />
			</IconTile>
			<div class="min-w-0 flex-1">
				<p class="flex items-center gap-2">
					<span class="truncate font-semibold">{props.displayName}</span>
					<Show when={props.isSelected}>
						<span class="flex-none text-secondary text-xs">
							{t("settings.inUse")}
						</span>
					</Show>
				</p>
				<p class="muted break-words text-[0.8125rem]">
					{props.session.isAuthenticated
						? t("common.signedIn")
						: props.session.loginInFlight
							? t("settings.signingIn")
							: props.session.error
								? t("settings.sessionError")
								: props.session.settled
									? t("settings.signedOut")
									: props.session.checking
										? t("settings.checkingSession")
										: t("settings.sessionUnknown")}
					{props.session.error ? ` - ${props.session.error}` : ""}
				</p>
			</div>
			<div class="flex flex-wrap items-center gap-2">
				<Show
					fallback={
						<button
							class="btn btn-tint btn-sm"
							disabled={!props.metaReachable}
							onClick={() => props.onLogin(props.source)}
							type="button"
						>
							{t("common.signIn")}
						</button>
					}
					when={props.session.isAuthenticated}
				>
					<Show when={!props.isSelected}>
						<button
							class="btn btn-sm"
							disabled={!props.metaReachable}
							onClick={() => props.onSelectSource(props.source)}
							type="button"
						>
							{t("settings.useThisSession")}
						</button>
					</Show>
					<button
						class="btn btn-ghost btn-sm"
						disabled={!props.metaReachable}
						onClick={() => props.onLogout(props.source)}
						type="button"
					>
						{t("settings.logOut")}
					</button>
				</Show>
			</div>
		</div>
	);
}
