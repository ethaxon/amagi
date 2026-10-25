import ExternalLink from "@lucide/solid/icons/external-link";
import KeyRound from "@lucide/solid/icons/key-round";
import LockKeyhole from "@lucide/solid/icons/lock-keyhole";
import ShieldCheck from "@lucide/solid/icons/shield-check";
import { createSignal, Show } from "solid-js";
import type { AppCoreTotpVerifyInput } from "../../../api-client";
import { Field } from "../../../components/ui/field";
import { IconTile, IconTileTone } from "../../../components/ui/icon-tile";
import { Notice, NoticeTone } from "../../../components/ui/notice";
import { useI18n } from "../../../i18n";
import { describePasskeyError } from "./passkey-errors";

/** A closed vault: says what it takes to open it, and nothing about what it holds. */
export function LockedVault(props: {
	name: string;
	supported: boolean;
	/** Known to have neither any passkey nor TOTP. */
	withoutAnyFactor: boolean;
	/** Whether at least one passkey is usable on the current origin. */
	hasAvailablePasskey: boolean;
	/** Whether the account has passkeys registered (possibly on another origin). */
	hasAnyPasskey: boolean;
	/** Whether TOTP authenticator is enabled for cross-domain unlock. */
	hasTotp: boolean;
	/** Whether the server WebAuthn policy accepts this page's origin. */
	callerOriginAllowed: boolean;
	/** Optional host override when passkeys cannot verify in this host. */
	checksElsewhere?: boolean;
	dashboardVaultUrl?: string | null;
	refreshing?: boolean;
	onOpenDashboard?: () => void;
	onRefreshStatus?: () => void;
	onRegister: () => void;
	onSetupTotp: () => void;
	/** Rejects with what to show. */
	onUnlockPasskey: () => Promise<void>;
	/** Rejects with what to show. */
	onUnlockTotp: (input: AppCoreTotpVerifyInput) => Promise<void>;
}) {
	const { t } = useI18n();
	const [busyPasskey, setBusyPasskey] = createSignal(false);
	const [busyTotp, setBusyTotp] = createSignal(false);
	const [useRecovery, setUseRecovery] = createSignal(false);
	const [totpCode, setTotpCode] = createSignal("");
	const [error, setError] = createSignal<string | null>(null);

	const originBlocked = () =>
		!props.checksElsewhere && !props.callerOriginAllowed;
	const canUnlockPasskey = () =>
		!props.checksElsewhere && props.supported && props.hasAvailablePasskey;

	const unlockPasskey = async () => {
		setError(null);
		setBusyPasskey(true);
		try {
			await props.onUnlockPasskey();
		} catch (cause) {
			setError(describePasskeyError(cause, t));
		} finally {
			setBusyPasskey(false);
		}
	};

	const unlockTotp = async (event: SubmitEvent) => {
		event.preventDefault();
		const trimmed = totpCode().trim();
		if (!trimmed) {
			return;
		}
		setError(null);
		setBusyTotp(true);
		try {
			await props.onUnlockTotp(
				useRecovery() ? { recoveryCode: trimmed } : { code: trimmed },
			);
			setTotpCode("");
		} catch (cause) {
			setError(describePasskeyError(cause, t));
		} finally {
			setBusyTotp(false);
		}
	};

	return (
		<section
			aria-label={t("vault.lockedVault")}
			class="surface mx-4 mb-5 px-4 py-8 @min-[40rem]/page:mx-6 @min-[40rem]/page:px-8 @min-[40rem]/page:py-12"
		>
			<IconTile size="lg" tone={IconTileTone.Seafoam}>
				<LockKeyhole />
			</IconTile>
			<h2 class="serif mt-4 break-words text-[1.375rem] leading-snug">
				{t("vault.nameIsLocked", { name: props.name })}
			</h2>
			<p class="muted mt-1.5 max-w-md">
				<Show
					fallback={t("vault.registerOrTotpFirstHint")}
					when={!props.withoutAnyFactor}
				>
					{props.hasTotp ? t("vault.unlockEitherHint") : t("vault.unlockHint")}
				</Show>
			</p>
			<Show when={props.checksElsewhere}>
				<div class="mt-4 max-w-lg">
					<Notice
						title={t("vault.passkeysWorkInDashboardTitle")}
						tone={NoticeTone.Info}
					>
						{t("vault.passkeysWorkInDashboardBody")}
					</Notice>
				</div>
			</Show>
			<Show when={originBlocked()}>
				<div class="mt-4 max-w-lg">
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
					!originBlocked() &&
					!props.checksElsewhere &&
					props.hasAnyPasskey &&
					!props.hasAvailablePasskey &&
					!props.hasTotp
				}
			>
				<div class="mt-4 max-w-lg">
					<Notice
						title={t("vault.passkeyUnavailable")}
						tone={NoticeTone.Warning}
					>
						{t("vault.passkeyOriginIncompatible")}
					</Notice>
				</div>
			</Show>
			<Show when={error()}>
				{(message) => (
					<div class="mt-4 max-w-lg">
						<Notice
							title={t("vault.theVaultWasNotUnlocked")}
							tone={NoticeTone.Error}
						>
							{message()}
						</Notice>
					</div>
				)}
			</Show>
			<div class="mt-5 space-y-5">
				<div class="flex flex-wrap items-center gap-2">
					<Show when={props.withoutAnyFactor && !props.checksElsewhere}>
						<button
							class="btn btn-primary"
							onClick={() => props.onSetupTotp()}
							type="button"
						>
							<ShieldCheck aria-hidden="true" class="size-4" />
							{t("vault.totpSetUp")}
						</button>
						<Show when={props.callerOriginAllowed}>
							<button
								class="btn btn-tint"
								disabled={!props.supported}
								onClick={() => props.onRegister()}
								type="button"
							>
								<KeyRound aria-hidden="true" class="size-4" />
								{t("vault.registerAPasskey")}
							</button>
						</Show>
					</Show>
					<Show
						when={
							!props.checksElsewhere &&
							props.callerOriginAllowed &&
							!props.withoutAnyFactor &&
							(props.hasAvailablePasskey ||
								(!props.supported && props.hasAnyPasskey))
						}
					>
						<button
							class="btn btn-primary"
							disabled={!props.supported || busyPasskey() || busyTotp()}
							onClick={() => void unlockPasskey()}
							type="button"
						>
							<KeyRound aria-hidden="true" class="size-4" />
							{busyPasskey()
								? t("vault.waitingForYourPasskey")
								: t("vault.unlockWithPasskey")}
						</button>
					</Show>
					<Show
						when={
							props.checksElsewhere ||
							originBlocked() ||
							(props.hasAnyPasskey && !props.hasAvailablePasskey)
						}
					>
						<Show when={props.dashboardVaultUrl}>
							<button
								class={props.hasTotp ? "btn btn-ghost" : "btn btn-primary"}
								onClick={() => props.onOpenDashboard?.()}
								type="button"
							>
								<ExternalLink aria-hidden="true" class="size-4" />
								{t("vault.openVaultInDashboard")}
							</button>
						</Show>
						<button
							class="btn btn-tint"
							disabled={props.refreshing}
							onClick={() => props.onRefreshStatus?.()}
							type="button"
						>
							{t("vault.refreshUnlockStatus")}
						</button>
					</Show>
				</div>
				<Show when={props.hasTotp}>
					<form
						class="max-w-sm space-y-3 border-t border-base-300 pt-4"
						onSubmit={(event) => void unlockTotp(event)}
					>
						<Field
							for="vault-unlock-totp-code"
							hint={t("vault.unlockWithTotpHint")}
							label={
								useRecovery()
									? t("vault.totpRecoveryCodeLabel")
									: t("vault.totpCodeLabel")
							}
						>
							<input
								autocomplete="one-time-code"
								class="input w-full font-mono"
								disabled={busyTotp() || busyPasskey()}
								id="vault-unlock-totp-code"
								inputmode={useRecovery() ? "text" : "numeric"}
								onInput={(event) => setTotpCode(event.currentTarget.value)}
								placeholder={
									useRecovery()
										? t("vault.totpRecoveryCodePlaceholder")
										: t("vault.totpCodePlaceholder")
								}
								type="text"
								value={totpCode()}
							/>
						</Field>
						<div class="flex flex-wrap items-center justify-between gap-2">
							<button
								class="btn btn-ghost btn-xs px-0"
								disabled={busyTotp()}
								onClick={() => {
									setUseRecovery(!useRecovery());
									setTotpCode("");
									setError(null);
								}}
								type="button"
							>
								{useRecovery()
									? t("vault.totpUseCode")
									: t("vault.totpUseRecoveryCode")}
							</button>
							<button
								class={
									canUnlockPasskey()
										? "btn btn-tint btn-sm"
										: "btn btn-primary btn-sm"
								}
								disabled={busyTotp() || busyPasskey() || !totpCode().trim()}
								type="submit"
							>
								<ShieldCheck aria-hidden="true" class="size-4" />
								{busyTotp()
									? t("vault.totpVerifying")
									: t("vault.unlockWithTotp")}
							</button>
						</div>
					</form>
				</Show>
			</div>
		</section>
	);
}
