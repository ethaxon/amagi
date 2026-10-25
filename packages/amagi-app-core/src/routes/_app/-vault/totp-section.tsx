import RefreshCw from "@lucide/solid/icons/refresh-cw";
import ShieldCheck from "@lucide/solid/icons/shield-check";
import Trash2 from "@lucide/solid/icons/trash";
import { createSignal, Match, Show, Switch } from "solid-js";
import type {
	AppCoreTotpRecoveryCodesResponse,
	AppCoreTotpStatusView,
	AppCoreTotpVerifyInput,
} from "../../../api-client";
import { Dialog } from "../../../components/ui/dialog";
import { IconTile, IconTileTone } from "../../../components/ui/icon-tile";
import { Notice, NoticeTone } from "../../../components/ui/notice";
import { StatusText, StatusTone } from "../../../components/ui/status-text";
import { useI18n } from "../../../i18n";
import { describePasskeyError } from "./passkey-errors";
import { RecoveryCodesPanel } from "./setup-totp";
import { StepUpVerifier } from "./step-up-verifier";

/** Authenticator app (TOTP + recovery codes) management section. */
export function TotpSection(props: {
	status: AppCoreTotpStatusView | null;
	loading: boolean;
	error: string | null;
	hasPasskeys: boolean;
	canUsePasskey: boolean;
	onSetup: () => void;
	onRetry: () => void;
	onVerifyPasskey: () => Promise<string>;
	onVerifyTotp: (input: AppCoreTotpVerifyInput) => Promise<string>;
	onRegenerateRecoveryCodes: (
		stepUpToken: string,
	) => Promise<AppCoreTotpRecoveryCodesResponse>;
	onDisable: (stepUpToken: string) => Promise<void>;
}) {
	const { t, formatDateTime } = useI18n();
	const [regenerating, setRegenerating] = createSignal(false);
	const [freshCodes, setFreshCodes] = createSignal<string[] | null>(null);
	const [disabling, setDisabling] = createSignal(false);
	const [actionBusy, setActionBusy] = createSignal(false);
	const [actionError, setActionError] = createSignal<string | null>(null);

	const runRegenerate = async (stepUpToken: string) => {
		setActionError(null);
		setActionBusy(true);
		try {
			const response = await props.onRegenerateRecoveryCodes(stepUpToken);
			setFreshCodes(response.recoveryCodes);
		} catch (cause) {
			setActionError(describePasskeyError(cause, t));
		} finally {
			setActionBusy(false);
		}
	};

	const runDisable = async (stepUpToken: string) => {
		setActionError(null);
		setActionBusy(true);
		try {
			await props.onDisable(stepUpToken);
			setDisabling(false);
		} catch (cause) {
			setActionError(describePasskeyError(cause, t));
		} finally {
			setActionBusy(false);
		}
	};

	return (
		<section
			aria-label={t("vault.totpSectionTitle")}
			class="surface mx-4 mb-6 p-4 @min-[40rem]/page:mx-6 @min-[40rem]/page:p-5"
		>
			<div class="flex flex-wrap items-center justify-between gap-2">
				<div class="flex items-center gap-2.5">
					<h2 class="section-title">{t("vault.totpSectionTitle")}</h2>
					<Show when={props.status}>
						{(current) => (
							<StatusText
								label={
									current().enabled
										? t("vault.totpEnabled")
										: t("vault.totpNotEnabled")
								}
								tone={current().enabled ? StatusTone.Ok : StatusTone.Idle}
							/>
						)}
					</Show>
				</div>
				<Show when={props.status && !props.status.enabled}>
					<button
						class="btn btn-primary btn-sm"
						onClick={() => props.onSetup()}
						type="button"
					>
						<ShieldCheck aria-hidden="true" class="size-4" />
						{t("vault.totpSetUp")}
					</button>
				</Show>
			</div>
			<p class="muted mt-1 max-w-2xl text-[0.8125rem]">
				{t("vault.totpSectionSubtitle")}
			</p>
			<div class="mt-3">
				<Switch>
					<Match when={props.error}>
						{(message) => (
							<Notice
								actions={
									<button
										class="btn btn-sm"
										onClick={() => props.onRetry()}
										type="button"
									>
										{t("common.retry")}
									</button>
								}
								title={t("vault.totpCouldNotBeLoaded")}
								tone={NoticeTone.Error}
							>
								{message()}
							</Notice>
						)}
					</Match>
					<Match when={props.loading}>
						<p class="muted" role="status">
							{t("vault.totpLoading")}
						</p>
					</Match>
					<Match when={props.status?.enabled}>
						{(_) => {
							const current = () => props.status as AppCoreTotpStatusView;
							return (
								<div class="space-y-3">
									<div class="flex flex-wrap items-center gap-3 py-1">
										<IconTile tone={IconTileTone.Seafoam}>
											<ShieldCheck />
										</IconTile>
										<div class="min-w-0 flex-1">
											<p class="font-medium">
												{t("vault.totpRecoveryRemaining", {
													remaining: current().recoveryCodesRemaining,
													total: current().recoveryCodesTotal,
												})}
											</p>
											<p class="muted text-[0.8125rem]">
												{[
													current().createdAt
														? t("vault.totpEnabledSince", {
																time: formatDateTime(
																	current().createdAt as string,
																),
															})
														: null,
													current().lastUsedAt
														? t("vault.totpLastUsed", {
																time: formatDateTime(
																	current().lastUsedAt as string,
																),
															})
														: null,
												]
													.filter(Boolean)
													.join(t("common.listSeparator"))}
											</p>
										</div>
										<div class="flex flex-wrap items-center gap-2">
											<button
												class="btn btn-tint btn-sm"
												onClick={() => {
													setActionError(null);
													setFreshCodes(null);
													setRegenerating(true);
												}}
												type="button"
											>
												<RefreshCw aria-hidden="true" class="size-4" />
												{t("vault.totpRegenerateRecovery")}
											</button>
											<button
												class="btn btn-ghost btn-sm text-error"
												onClick={() => {
													setActionError(null);
													setDisabling(true);
												}}
												type="button"
											>
												<Trash2 aria-hidden="true" class="size-4" />
												{t("vault.totpDisable")}
											</button>
										</div>
									</div>
									<Show when={current().recoveryCodesRemaining <= 2}>
										<Notice
											title={t("vault.totpRecoveryRemaining", {
												remaining: current().recoveryCodesRemaining,
												total: current().recoveryCodesTotal,
											})}
											tone={NoticeTone.Warning}
										>
											{t("vault.totpRecoveryLowWarning")}
										</Notice>
									</Show>
								</div>
							);
						}}
					</Match>
				</Switch>
			</div>

			<Dialog
				onClose={() => {
					setRegenerating(false);
					setFreshCodes(null);
					setActionError(null);
				}}
				open={regenerating()}
				title={t("vault.totpRegenerateRecovery")}
			>
				<Show
					fallback={
						<div class="space-y-3">
							<StepUpVerifier
								busy={actionBusy()}
								canUsePasskey={props.canUsePasskey}
								canUseTotp={true}
								onVerified={runRegenerate}
								onVerifyPasskey={props.onVerifyPasskey}
								onVerifyTotp={props.onVerifyTotp}
							/>
							<Show when={actionError()}>
								{(message) => (
									<Notice
										title={t("vault.totpSetupFailed")}
										tone={NoticeTone.Error}
									>
										{message()}
									</Notice>
								)}
							</Show>
						</div>
					}
					when={freshCodes()}
				>
					{(codes) => (
						<RecoveryCodesPanel
							codes={codes()}
							doneLabel={t("vault.totpCodesSavedDone")}
							onDone={() => {
								setRegenerating(false);
								setFreshCodes(null);
							}}
						/>
					)}
				</Show>
			</Dialog>

			<Dialog
				onClose={() => {
					setDisabling(false);
					setActionError(null);
				}}
				open={disabling()}
				title={t("vault.totpDisableTitle")}
			>
				<div class="space-y-4">
					<p class="muted text-[0.875rem]">{t("vault.totpDisableBody")}</p>
					<Show when={props.hasPasskeys}>
						<Notice
							title={t("vault.recommendTotpBannerTitle")}
							tone={NoticeTone.Warning}
						>
							{t("vault.totpDisableDeadlockWarning")}
						</Notice>
					</Show>
					<StepUpVerifier
						busy={actionBusy()}
						canUsePasskey={props.canUsePasskey}
						canUseTotp={true}
						destructive
						onVerified={runDisable}
						onVerifyPasskey={props.onVerifyPasskey}
						onVerifyTotp={props.onVerifyTotp}
						passkeyLabel={t("vault.totpDisable")}
						totpLabel={t("vault.totpDisable")}
					/>
					<Show when={actionError()}>
						{(message) => (
							<Notice
								title={t("vault.totpDisableTitle")}
								tone={NoticeTone.Error}
							>
								{message()}
							</Notice>
						)}
					</Show>
				</div>
			</Dialog>
		</section>
	);
}
