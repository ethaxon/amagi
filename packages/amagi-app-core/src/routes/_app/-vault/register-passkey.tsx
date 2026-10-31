import { createSignal, Show } from "solid-js";
import {
	type AppCoreTotpVerifyInput,
	AppCoreVaultErrorCode,
	AppCoreWebAuthnRpMode,
	apiErrorCode,
} from "../../../api-client";
import { Field } from "../../../components/ui/field";
import { Notice, NoticeTone } from "../../../components/ui/notice";
import { useI18n } from "../../../i18n";
import { describePasskeyError } from "./passkey-errors";
import { StepUpVerifier } from "./step-up-verifier";

const RegisterStep = {
	Verify: "verify",
	Create: "create",
} as const;

type RegisterStep = (typeof RegisterStep)[keyof typeof RegisterStep];

/** Contents of the passkey registration dialog. */
export function RegisterPasskey(props: {
	/** The account already has at least one vault factor, so step-up is needed. */
	verifyFirst: boolean;
	canUsePasskey: boolean;
	canUseTotp: boolean;
	/** Single-use step-up token pre-issued by the TOTP sidecar flow. */
	initialStepUpToken?: string | null;
	/** Extension hosts may choose between Scheme A (default) and Scheme B (shared). */
	isExtensionOrigin?: boolean;
	dashboardOrigin?: string | null;
	/** Resolves to the proof that a registered passkey was used; rejects with what to show. */
	onVerify: () => Promise<string>;
	/** Resolves to the proof that TOTP/recovery code was used; rejects with what to show. */
	onVerifyTotp: (input: AppCoreTotpVerifyInput) => Promise<string>;
	/** Rejects with what to show. */
	onRegister: (input: {
		nickname: string;
		stepUpToken?: string;
		rpMode?: AppCoreWebAuthnRpMode;
	}) => Promise<void>;
}) {
	const { t } = useI18n();
	const [nickname, setNickname] = createSignal("");
	const [rpMode, setRpMode] = createSignal<AppCoreWebAuthnRpMode>(
		AppCoreWebAuthnRpMode.Origin,
	);
	const [verifiedStepUpToken, setVerifiedStepUpToken] = createSignal<
		string | null
	>(null);
	const stepUpToken = () =>
		verifiedStepUpToken() ?? props.initialStepUpToken ?? null;
	const [step, setStep] = createSignal<RegisterStep | null>(null);
	const [error, setError] = createSignal<{
		title: string;
		message: string;
	} | null>(null);

	const needsInteractiveStepUp = () =>
		props.verifyFirst &&
		!stepUpToken() &&
		(props.canUseTotp || !props.canUsePasskey);

	const register = async () => {
		const entered = nickname().trim();
		const selectedRpMode = props.isExtensionOrigin ? rpMode() : undefined;
		let current = RegisterStep.Create as RegisterStep;
		const enter = (next: RegisterStep) => {
			current = next;
			setStep(next);
		};
		const verifiedRegister = async () => {
			enter(RegisterStep.Verify);
			const token = await props.onVerify();
			enter(RegisterStep.Create);
			await props.onRegister({
				nickname: entered,
				stepUpToken: token,
				...(selectedRpMode ? { rpMode: selectedRpMode } : {}),
			});
		};
		setError(null);
		try {
			const existingToken = stepUpToken();
			if (existingToken) {
				enter(RegisterStep.Create);
				await props.onRegister({
					nickname: entered,
					stepUpToken: existingToken,
					...(selectedRpMode ? { rpMode: selectedRpMode } : {}),
				});
				return;
			}
			if (props.verifyFirst) {
				await verifiedRegister();
				return;
			}
			enter(RegisterStep.Create);
			try {
				await props.onRegister({
					nickname: entered,
					...(selectedRpMode ? { rpMode: selectedRpMode } : {}),
				});
			} catch (cause) {
				// The list of factors was not known here, or grew in another window.
				if (apiErrorCode(cause) !== AppCoreVaultErrorCode.StepUpRequired) {
					throw cause;
				}
				await verifiedRegister();
			}
		} catch (cause) {
			setError({
				title:
					current === RegisterStep.Verify
						? t("vault.existingPasskeyNotConfirmed")
						: t("vault.thePasskeyWasNotRegistered"),
				message: describePasskeyError(cause, t),
			});
		} finally {
			setStep(null);
		}
	};

	return (
		<Show
			fallback={
				<form
					class="form-stack"
					onSubmit={(event) => {
						event.preventDefault();
						void register();
					}}
				>
					<Show
						fallback={
							<p class="muted">
								{t("vault.browserAsksConfirmFingerprintFace")}
							</p>
						}
						when={props.verifyFirst && !stepUpToken()}
					>
						<p class="muted">{t("vault.browserAsksTwiceFirstPasskey")}</p>
					</Show>
					<Field
						for="passkey-nickname"
						hint={t("vault.optionalHelpsTellPasskeysApart")}
						label={t("vault.nickname")}
					>
						<input
							aria-describedby="passkey-nickname-hint"
							autocomplete="off"
							autofocus
							class="input w-full"
							id="passkey-nickname"
							maxlength={120}
							onInput={(event) => setNickname(event.currentTarget.value)}
							placeholder="MacBook Touch ID"
							type="text"
							value={nickname()}
						/>
					</Field>
					<Show when={props.isExtensionOrigin}>
						<Field
							for="passkey-rp-mode"
							hint={t("vault.passkeyBindingHint")}
							label={t("vault.passkeyBindingMode")}
						>
							<select
								class="select select-sm w-full"
								id="passkey-rp-mode"
								onChange={(event) =>
									setRpMode(event.currentTarget.value as AppCoreWebAuthnRpMode)
								}
								value={rpMode()}
							>
								<option value={AppCoreWebAuthnRpMode.Origin}>
									{t("vault.passkeyBindingOrigin")}
								</option>
								<option value={AppCoreWebAuthnRpMode.Shared}>
									{t("vault.passkeyBindingShared", {
										origin: props.dashboardOrigin ?? "Dashboard",
									})}
								</option>
							</select>
						</Field>
					</Show>
					<Show when={error()}>
						{(failure) => (
							<Notice title={failure().title} tone={NoticeTone.Error}>
								{failure().message}
							</Notice>
						)}
					</Show>
					<button
						class="btn btn-primary btn-sm"
						disabled={step() !== null}
						type="submit"
					>
						{step() === RegisterStep.Verify
							? t("vault.confirmPasskeyHave")
							: step() === RegisterStep.Create
								? t("vault.waitingForYourNewPasskey")
								: props.verifyFirst && !stepUpToken()
									? t("vault.verifyAndContinue")
									: t("vault.continue")}
					</button>
				</form>
			}
			when={needsInteractiveStepUp()}
		>
			<StepUpVerifier
				canUsePasskey={props.canUsePasskey}
				canUseTotp={props.canUseTotp}
				onVerified={(token) => {
					setVerifiedStepUpToken(token);
				}}
				onVerifyPasskey={props.onVerify}
				onVerifyTotp={props.onVerifyTotp}
			/>
		</Show>
	);
}
