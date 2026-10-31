import KeyRound from "@lucide/solid/icons/key-round";
import ShieldCheck from "@lucide/solid/icons/shield-check";
import { createSignal, flush, Show } from "solid-js";
import type { AppCoreTotpVerifyInput } from "../../../api-client";
import { Field } from "../../../components/ui/field";
import { Notice, NoticeTone } from "../../../components/ui/notice";
import { useI18n } from "../../../i18n";
import { describePasskeyError } from "./passkey-errors";

/**
 * Lets the user prove possession of an existing vault factor (an available
 * passkey on this origin, or TOTP / recovery code) to obtain a single-use
 * step-up token.
 */
export function StepUpVerifier(props: {
	canUsePasskey: boolean;
	canUseTotp: boolean;
	busy?: boolean;
	destructive?: boolean;
	passkeyLabel?: string;
	totpLabel?: string;
	onVerifyPasskey: () => Promise<string>;
	onVerifyTotp: (input: AppCoreTotpVerifyInput) => Promise<string>;
	onVerified: (stepUpToken: string) => Promise<void> | void;
}) {
	const { t } = useI18n();
	const [busy, setBusy] = createSignal(false);
	const [useRecovery, setUseRecovery] = createSignal(false);
	const [code, setCode] = createSignal("");
	const [error, setError] = createSignal<string | null>(null);

	const isBusy = () => busy() || (props.busy ?? false);

	const verifyPasskey = async () => {
		setError(null);
		setBusy(true);
		flush();
		try {
			const token = await props.onVerifyPasskey();
			await props.onVerified(token);
		} catch (cause) {
			setError(describePasskeyError(cause, t));
		} finally {
			setBusy(false);
		}
	};

	const verifyTotp = async (event: SubmitEvent) => {
		event.preventDefault();
		const trimmed = code().trim();
		if (!trimmed) {
			return;
		}
		setError(null);
		setBusy(true);
		flush();
		try {
			const token = await props.onVerifyTotp(
				useRecovery() ? { recoveryCode: trimmed } : { code: trimmed },
			);
			setCode("");
			await props.onVerified(token);
		} catch (cause) {
			setError(describePasskeyError(cause, t));
		} finally {
			setBusy(false);
		}
	};

	return (
		<div class="form-stack">
			<Show
				fallback={
					<Notice title={t("vault.stepUpTitle")} tone={NoticeTone.Warning}>
						{t("vault.noUsableFactorToVerify")}
					</Notice>
				}
				when={props.canUsePasskey || props.canUseTotp}
			>
				<p class="muted text-[0.875rem]">{t("vault.stepUpChooseMethod")}</p>
				<Show when={props.canUsePasskey}>
					<button
						class={[
							"btn btn-sm w-full justify-center",
							props.destructive ? "btn-error" : "btn-primary",
						]}
						disabled={isBusy()}
						onClick={() => void verifyPasskey()}
						type="button"
					>
						<KeyRound aria-hidden="true" class="size-4" />
						{isBusy()
							? t("vault.waitingForYourPasskey")
							: (props.passkeyLabel ?? t("vault.stepUpWithPasskey"))}
					</button>
				</Show>
				<Show when={props.canUseTotp}>
					<form
						class="control-stack"
						onSubmit={(event) => void verifyTotp(event)}
					>
						<Field
							for="step-up-totp-input"
							label={
								useRecovery()
									? t("vault.totpRecoveryCodeLabel")
									: t("vault.totpCodeLabel")
							}
						>
							<input
								autocomplete="one-time-code"
								class="input w-full font-mono"
								disabled={isBusy()}
								id="step-up-totp-input"
								inputmode={useRecovery() ? "text" : "numeric"}
								onInput={(event) => setCode(event.currentTarget.value)}
								placeholder={
									useRecovery()
										? t("vault.totpRecoveryCodePlaceholder")
										: t("vault.totpCodePlaceholder")
								}
								type="text"
								value={code()}
							/>
						</Field>
						<div class="action-group justify-between">
							<button
								class="btn btn-ghost btn-xs px-0"
								disabled={isBusy()}
								onClick={() => {
									setUseRecovery(!useRecovery());
									setCode("");
									setError(null);
								}}
								type="button"
							>
								{useRecovery()
									? t("vault.totpUseCode")
									: t("vault.totpUseRecoveryCode")}
							</button>
							<button
								class={[
									"btn btn-sm",
									props.destructive
										? "btn-error"
										: props.canUsePasskey
											? "btn-tint"
											: "btn-primary",
								]}
								disabled={isBusy() || !code().trim()}
								type="submit"
							>
								<ShieldCheck aria-hidden="true" class="size-4" />
								{isBusy()
									? t("vault.totpVerifying")
									: (props.totpLabel ?? t("vault.stepUpWithTotp"))}
							</button>
						</div>
					</form>
				</Show>
			</Show>
			<Show when={error()}>
				{(message) => (
					<Notice
						title={t("vault.thePasskeyWasNotConfirmed")}
						tone={NoticeTone.Error}
					>
						{message()}
					</Notice>
				)}
			</Show>
		</div>
	);
}
