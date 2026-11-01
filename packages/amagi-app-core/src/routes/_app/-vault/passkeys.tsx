import ExternalLink from "@lucide/solid/icons/external-link";
import KeyRound from "@lucide/solid/icons/key-round";
import Plus from "@lucide/solid/icons/plus";
import Trash2 from "@lucide/solid/icons/trash";
import { createSignal, For, flush, Match, Show, Switch } from "solid-js";
import {
	type AppCoreTotpVerifyInput,
	type AppCoreWebAuthnCredentialView,
	AppCoreWebAuthnRpMode,
	AppCoreWebAuthnUnavailableReason,
} from "../../../api-client";
import {
	ConfirmDialog,
	Dialog,
	DialogClosedBy,
} from "../../../components/ui/dialog";
import { IconTile } from "../../../components/ui/icon-tile";
import { Notice, NoticeTone } from "../../../components/ui/notice";
import { StatusText, StatusTone } from "../../../components/ui/status-text";
import { type SimpleMessageKey, type Translate, useI18n } from "../../../i18n";
import { describePasskeyError } from "./passkey-errors";
import { StepUpVerifier } from "./step-up-verifier";

const transportLabels: Record<string, SimpleMessageKey> = {
	internal: "vault.thisDevice",
	hybrid: "vault.anotherDevice",
	usb: "vault.usbKey",
	nfc: "vault.nfcKey",
	ble: "vault.bluetoothKey",
	"smart-card": "vault.smartCard",
};

/** What can unlock this account's vaults via WebAuthn. */
export function Passkeys(props: {
	credentials: readonly AppCoreWebAuthnCredentialView[];
	loading: boolean;
	error: string | null;
	supported: boolean;
	/** Optional host override when a host cannot perform WebAuthn directly. */
	checksElsewhere: boolean;
	/** Whether the server WebAuthn policy accepts this page's origin. */
	callerOriginAllowed: boolean;
	canUsePasskey: boolean;
	canUseTotp: boolean;
	dashboardVaultUrl?: string | null;
	onOpenDashboard?: () => void;
	onRegister: () => void;
	/** Resolves to the proof that a registered passkey was used; rejects with what to show. */
	onVerify: () => Promise<string>;
	/** Resolves to the proof that TOTP/recovery code was used; rejects with what to show. */
	onVerifyTotp: (input: AppCoreTotpVerifyInput) => Promise<string>;
	/** Rejects with what to show. */
	onDelete: (credentialId: string, stepUpToken: string) => Promise<void>;
	onRetry: () => void;
}) {
	const { t, formatDateTime } = useI18n();
	const [deleting, setDeleting] =
		createSignal<AppCoreWebAuthnCredentialView | null>(null);
	const [busy, setBusy] = createSignal(false);
	const [error, setError] = createSignal<{
		title: string;
		message: string;
	} | null>(null);

	const originBlocked = () =>
		!props.checksElsewhere && !props.callerOriginAllowed;
	const canVerifyHere = () =>
		!props.checksElsewhere && (props.canUsePasskey || props.canUseTotp);

	const removeWithPasskey = async (target: AppCoreWebAuthnCredentialView) => {
		let title = t("vault.thePasskeyWasNotConfirmed");
		setError(null);
		setBusy(true);
		// The mutation would hold these back until the browser has answered.
		flush();
		try {
			const stepUpToken = await props.onVerify();
			// Cancelled while the browser was asking.
			if (deleting() !== target) {
				return;
			}
			title = t("vault.thePasskeyWasNotDeleted");
			await props.onDelete(target.id, stepUpToken);
			setDeleting(null);
		} catch (cause) {
			if (deleting() === target) {
				setError({ title, message: describePasskeyError(cause, t) });
			}
		} finally {
			setBusy(false);
		}
	};

	const removeWithToken = async (
		target: AppCoreWebAuthnCredentialView,
		stepUpToken: string,
	) => {
		setError(null);
		setBusy(true);
		flush();
		try {
			if (deleting() !== target) {
				return;
			}
			await props.onDelete(target.id, stepUpToken);
			setDeleting(null);
		} catch (cause) {
			if (deleting() === target) {
				setError({
					title: t("vault.thePasskeyWasNotDeleted"),
					message: describePasskeyError(cause, t),
				});
			}
		} finally {
			setBusy(false);
		}
	};

	const describeAvailability = (entry: AppCoreWebAuthnCredentialView) => {
		if (!props.supported) {
			return {
				available: false,
				label: t("vault.passkeyUnavailable"),
				reason: t("vault.passkeyUnavailableUnsupported"),
			};
		}
		const availability = entry.availability;
		if (!availability || availability.available) {
			return {
				available: true,
				label:
					availability?.matchMode === AppCoreWebAuthnRpMode.Shared
						? t("vault.passkeyAvailableShared")
						: t("vault.passkeyAvailable"),
				reason: null,
			};
		}
		let reason: string;
		switch (availability.unavailableReason) {
			case AppCoreWebAuthnUnavailableReason.ExtensionMismatch:
				reason = t("vault.passkeyUnavailableExtensionMismatch", {
					origin: entry.origin,
				});
				break;
			case AppCoreWebAuthnUnavailableReason.OriginNotAllowed:
				reason = t("vault.passkeyUnavailableOriginNotAllowed");
				break;
			default:
				reason = t("vault.passkeyUnavailableOriginMismatch", {
					origin: entry.origin,
				});
				break;
		}
		return {
			available: false,
			label: t("vault.passkeyUnavailable"),
			reason,
		};
	};

	return (
		<section aria-label={t("vault.passkeys")} class="surface panel-padding">
			<div class="section-heading">
				<h2 class="section-title">{t("vault.passkeys")}</h2>
				<Show
					when={
						!props.checksElsewhere &&
						props.callerOriginAllowed &&
						props.supported
					}
				>
					<button
						class="btn btn-tint btn-sm"
						onClick={() => props.onRegister()}
						type="button"
					>
						<Plus aria-hidden="true" class="size-4" />
						{t("vault.registerPasskey")}
					</button>
				</Show>
				<Show
					when={
						(props.checksElsewhere || originBlocked()) &&
						props.dashboardVaultUrl
					}
				>
					<button
						class="btn btn-tint btn-sm"
						onClick={() => props.onOpenDashboard?.()}
						type="button"
					>
						<ExternalLink aria-hidden="true" class="size-4" />
						{t("vault.manageInDashboard")}
					</button>
				</Show>
			</div>
			<p class="caption max-w-2xl">
				{t("vault.eachThemUnlocksAnyVaults")}
				<Show when={props.credentials.length > 0}>
					{" "}
					{t("vault.addingAnotherOrDeletingOne")}
				</Show>
			</p>
			<Show when={props.checksElsewhere}>
				<div class="mt-3">
					<Notice
						title={t("vault.passkeysWorkInDashboardTitle")}
						tone={NoticeTone.Info}
					>
						{t("vault.passkeysWorkInDashboardBody")}
					</Notice>
				</div>
			</Show>
			<Show when={originBlocked()}>
				<div class="mt-3">
					<Notice
						title={t("vault.passkeysNotAllowedHereTitle")}
						tone={NoticeTone.Warning}
					>
						{t("vault.passkeysNotAllowedHereBody")}
					</Notice>
				</div>
			</Show>
			<Show
				when={
					!props.checksElsewhere &&
					props.callerOriginAllowed &&
					!props.supported
				}
			>
				<div class="mt-3">
					<Notice
						title={t("vault.passkeysDoNotWorkWindow")}
						tone={NoticeTone.Info}
					>
						{t("vault.browserNoPasskeySupportOr")}
					</Notice>
				</div>
			</Show>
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
								title={t("vault.passkeysCouldNotBeLoaded")}
								tone={NoticeTone.Error}
							>
								{message()}
							</Notice>
						)}
					</Match>
					<Match when={props.loading}>
						<p class="muted" role="status">
							{t("vault.loadingPasskeys")}
						</p>
					</Match>
					<Match when={props.credentials.length === 0}>
						<p class="muted">{t("vault.noPasskeysRegisteredYet")}</p>
					</Match>
					<Match when={props.credentials.length > 0}>
						<ul class="space-y-1.5">
							<For each={props.credentials} keyed={(entry) => entry.id}>
								{(entry) => {
									const status = () => describeAvailability(entry());
									return (
										<li class="flex items-start gap-3 py-1.5">
											<IconTile>
												<KeyRound />
											</IconTile>
											<span class="min-w-0 flex-1">
												<span class="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
													<span class="truncate font-medium">
														{passkeyName(entry(), t)}
													</span>
													<StatusText
														class="text-[0.8125rem]"
														label={status().label}
														tone={
															status().available
																? StatusTone.Ok
																: StatusTone.Error
														}
													/>
												</span>
												<Show when={status().reason}>
													{(reason) => (
														<span class="block break-words text-[0.8125rem] text-error">
															{reason()}
														</span>
													)}
												</Show>
												<span class="muted block break-words text-[0.8125rem]">
													{[
														...entry().transports.map((value) => {
															const label = transportLabels[value];
															return label ? t(label) : value;
														}),
														entry().origin || null,
														t("vault.addedTime", {
															time: formatDateTime(entry().createdAt),
														}),
													]
														.filter(Boolean)
														.join(t("common.listSeparator"))}
												</span>
											</span>
											<button
												aria-label={t("vault.deletePasskeyName", {
													name: passkeyName(entry(), t),
												})}
												class="btn btn-ghost btn-square btn-sm flex-none"
												disabled={
													busy() || (!canVerifyHere() && !props.checksElsewhere)
												}
												onClick={() => {
													setError(null);
													setDeleting({ ...entry() });
												}}
												title={t("vault.deletePasskey")}
												type="button"
											>
												<Trash2 aria-hidden="true" class="size-4" />
											</button>
										</li>
									);
								}}
							</For>
						</ul>
					</Match>
				</Switch>
			</div>
			<Dialog
				closedBy={DialogClosedBy.CloseRequest}
				onClose={() => setDeleting(null)}
				open={props.checksElsewhere && deleting() !== null}
				title={t("vault.deleteItInTheDashboard")}
			>
				<p class="muted">
					{t("vault.deletingNameTakesCheckOne", {
						name: passkeyName(deleting(), t),
					})}
				</p>
				<Show when={props.dashboardVaultUrl}>
					<div class="mt-4 flex justify-end">
						<button
							class="btn btn-primary btn-sm"
							onClick={() => props.onOpenDashboard?.()}
							type="button"
						>
							<ExternalLink aria-hidden="true" class="size-4" />
							{t("vault.openVaultInDashboard")}
						</button>
					</div>
				</Show>
			</Dialog>
			<ConfirmDialog
				closedBy={DialogClosedBy.CloseRequest}
				busy={busy()}
				confirmLabel={
					busy() ? t("vault.waitingForYourPasskey") : t("vault.verifyAndDelete")
				}
				destructive
				onCancel={() => setDeleting(null)}
				onConfirm={() => {
					const target = deleting();
					if (target) {
						void removeWithPasskey(target);
					}
				}}
				open={
					!props.checksElsewhere && !props.canUseTotp && deleting() !== null
				}
				title={t("common.deleteName", { name: passkeyName(deleting(), t) })}
			>
				{props.credentials.length === 1
					? t("vault.onlyPasskeyNoVaultCan")
					: t("vault.willNoLongerUnlockVaults")}{" "}
				{t("vault.deviceKeepsOwnCopyUntil")}
				<Show when={error()}>
					{(failure) => (
						<div class="mt-4">
							<Notice title={failure().title} tone={NoticeTone.Error}>
								{failure().message}
							</Notice>
						</div>
					)}
				</Show>
			</ConfirmDialog>
			<Dialog
				closedBy={DialogClosedBy.CloseRequest}
				onClose={() => setDeleting(null)}
				open={!props.checksElsewhere && props.canUseTotp && deleting() !== null}
				title={t("common.deleteName", { name: passkeyName(deleting(), t) })}
			>
				<div class="form-stack">
					<p class="muted text-[0.875rem]">
						{props.credentials.length === 1
							? t("vault.onlyPasskeyNoVaultCan")
							: t("vault.willNoLongerUnlockVaults")}{" "}
						{t("vault.deviceKeepsOwnCopyUntil")}
					</p>
					<StepUpVerifier
						busy={busy()}
						canUsePasskey={props.canUsePasskey}
						canUseTotp={props.canUseTotp}
						destructive
						onVerified={async (token) => {
							const target = deleting();
							if (target) {
								await removeWithToken(target, token);
							}
						}}
						onVerifyPasskey={props.onVerify}
						onVerifyTotp={props.onVerifyTotp}
						passkeyLabel={t("vault.verifyAndDelete")}
						totpLabel={t("vault.verifyAndDelete")}
					/>
					<Show when={error()}>
						{(failure) => (
							<Notice title={failure().title} tone={NoticeTone.Error}>
								{failure().message}
							</Notice>
						)}
					</Show>
				</div>
			</Dialog>
		</section>
	);
}

function passkeyName(
	entry: AppCoreWebAuthnCredentialView | null,
	t: Translate,
): string {
	return entry?.nickname || t("vault.passkey");
}
