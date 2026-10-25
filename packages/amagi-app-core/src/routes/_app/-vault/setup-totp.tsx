import Copy from "@lucide/solid/icons/copy";
import Download from "@lucide/solid/icons/download";
import { createEffect, createSignal, For, Match, Show, Switch } from "solid-js";
import { toast } from "solid-sonner";
import type {
	AppCoreTotpSetupFinishResponse,
	AppCoreTotpSetupStartResponse,
	AppCoreTotpVerifyInput,
} from "../../../api-client";
import { useAppServices } from "../../../app";

import { Field } from "../../../components/ui/field";
import { Notice, NoticeTone } from "../../../components/ui/notice";
import { useI18n } from "../../../i18n";
import { describePasskeyError } from "./passkey-errors";
import { StepUpVerifier } from "./step-up-verifier";

interface QrMatrix {
	viewBox: number;
	path: string;
}

async function buildQrMatrix(value: string): Promise<QrMatrix> {
	const mod = await import("qrcode");
	const qrcode = mod.default ?? mod;
	const qr = qrcode.create(value, { errorCorrectionLevel: "M" });
	const size = qr.modules.size;
	const quiet = 2;
	const segments: string[] = [];
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			if (qr.modules.get(x, y)) {
				segments.push(`M${x + quiet},${y + quiet}h1v1h-1z`);
			}
		}
	}
	return { viewBox: size + quiet * 2, path: segments.join("") };
}

/** Renders a pure vector SVG QR code without innerHTML or external image requests. */
function QrCodeSvg(props: { matrix: QrMatrix; label: string }) {
	return (
		<svg
			aria-label={props.label}
			class="mx-auto size-44 rounded-field border border-base-300 bg-white p-2 text-black"
			role="img"
			viewBox={`0 0 ${props.matrix.viewBox} ${props.matrix.viewBox}`}
		>
			<rect
				fill="#ffffff"
				height={props.matrix.viewBox}
				width={props.matrix.viewBox}
			/>
			<path d={props.matrix.path} fill="#111111" />
		</svg>
	);
}

export function RecoveryCodesPanel(props: {
	codes: readonly string[];
	doneLabel: string;
	onDone: () => void;
}) {
	const { t } = useI18n();
	const { presentation } = useAppServices().hostConfig;

	const copyAll = async () => {
		try {
			await presentation.writeClipboardText(props.codes.join("\n"));
			toast.success(t("vault.totpCodesCopied"));
		} catch {
			// Clipboard may be unavailable in restricted contexts; codes remain selectable.
		}
	};

	const downloadTxt = () => {
		const content = [
			"Amagi Vault Recovery Codes",
			"Each code can be used once. Store this file safely.",
			"",
			...props.codes,
			"",
		].join("\n");
		presentation.downloadText({
			text: content,
			filename: "amagi-vault-recovery-codes.txt",
			contentType: "text/plain;charset=utf-8",
		});
	};

	return (
		<div class="space-y-4">
			<Notice title={t("vault.totpRecoveryTitle")} tone={NoticeTone.Warning}>
				{t("vault.totpRecoverySubtitle")}
			</Notice>
			<ul class="grid grid-cols-2 gap-2 rounded-field border border-base-300 bg-base-200/40 p-3 font-mono text-[0.875rem]">
				<For each={props.codes}>
					{(entry) => <li class="select-all text-center">{entry}</li>}
				</For>
			</ul>
			<div class="flex flex-wrap items-center gap-2">
				<button
					class="btn btn-tint btn-sm"
					onClick={() => void copyAll()}
					type="button"
				>
					<Copy aria-hidden="true" class="size-4" />
					{t("vault.totpCopyCodes")}
				</button>
				<button
					class="btn btn-ghost btn-sm"
					onClick={() => downloadTxt()}
					type="button"
				>
					<Download aria-hidden="true" class="size-4" />
					{t("vault.totpDownloadCodes")}
				</button>
			</div>
			<div class="flex justify-end pt-2">
				<button
					class="btn btn-primary btn-sm"
					onClick={() => props.onDone()}
					type="button"
				>
					{props.doneLabel}
				</button>
			</div>
		</div>
	);
}

export function SetupTotp(props: {
	requireStepUp: boolean;
	canUsePasskey: boolean;
	sidecarForPasskey?: boolean;
	onVerifyPasskey: () => Promise<string>;
	onVerifyTotp: (input: AppCoreTotpVerifyInput) => Promise<string>;
	onStart: (stepUpToken?: string) => Promise<AppCoreTotpSetupStartResponse>;
	onFinish: (input: {
		setupId: string;
		code: string;
	}) => Promise<AppCoreTotpSetupFinishResponse>;
	onComplete: (result: AppCoreTotpSetupFinishResponse) => void;
}) {
	const { t } = useI18n();
	const { presentation } = useAppServices().hostConfig;

	const [setup, setSetup] = createSignal<{
		response: AppCoreTotpSetupStartResponse;
		qr: QrMatrix;
	} | null>(null);
	const [finished, setFinished] =
		createSignal<AppCoreTotpSetupFinishResponse | null>(null);
	const [starting, setStarting] = createSignal(false);
	const [submitting, setSubmitting] = createSignal(false);
	const [code, setCode] = createSignal("");
	const [error, setError] = createSignal<string | null>(null);
	let autoStarted = false;

	const startSetup = async (stepUpToken?: string) => {
		setError(null);
		setStarting(true);
		try {
			const response = await props.onStart(stepUpToken);
			const qr = await buildQrMatrix(response.otpauthUri);
			setSetup({ response, qr });
		} catch (cause) {
			setError(describePasskeyError(cause, t));
		} finally {
			setStarting(false);
		}
	};

	createEffect(
		() => props.requireStepUp,
		(requireStepUp) => {
			if (!requireStepUp && !autoStarted) {
				autoStarted = true;
				void startSetup();
			}
		},
	);

	const verifyAndEnable = async (event: SubmitEvent) => {
		event.preventDefault();
		const activeSetup = setup();
		const entered = code().trim();
		if (!activeSetup || !entered) {
			return;
		}
		setError(null);
		setSubmitting(true);
		try {
			const result = await props.onFinish({
				setupId: activeSetup.response.setupId,
				code: entered,
			});
			setFinished(result);
		} catch (cause) {
			setError(describePasskeyError(cause, t));
		} finally {
			setSubmitting(false);
		}
	};

	const copySecret = async (secret: string) => {
		try {
			await presentation.writeClipboardText(secret);
			toast.success(t("vault.totpKeyCopied"));
		} catch {
			// Secret remains selectable in the UI.
		}
	};

	return (
		<Switch>
			<Match when={finished()}>
				{(result) => (
					<RecoveryCodesPanel
						codes={result().recoveryCodes}
						doneLabel={
							props.sidecarForPasskey
								? t("vault.totpCodesSavedContinuePasskey")
								: t("vault.totpCodesSavedDone")
						}
						onDone={() => props.onComplete(result())}
					/>
				)}
			</Match>
			<Match when={setup()}>
				{(active) => (
					<form
						class="space-y-4"
						onSubmit={(event) => void verifyAndEnable(event)}
					>
						<p class="muted text-[0.875rem]">{t("vault.totpScanQrHint")}</p>
						<QrCodeSvg label={t("vault.totpSetupTitle")} matrix={active().qr} />
						<div class="rounded-field border border-base-300 bg-base-200/40 p-3">
							<div class="flex items-center justify-between gap-2">
								<span class="muted text-[0.75rem]">
									{t("vault.totpManualKey")}
								</span>
								<button
									class="btn btn-ghost btn-xs"
									onClick={() => void copySecret(active().response.secret)}
									type="button"
								>
									<Copy aria-hidden="true" class="size-3.5" />
									{t("vault.totpCopyKey")}
								</button>
							</div>
							<p class="mt-1 select-all break-all font-mono text-[0.875rem]">
								{active().response.secret}
							</p>
						</div>
						<Field for="totp-setup-code" label={t("vault.totpCodeLabel")}>
							<input
								autocomplete="one-time-code"
								autofocus
								class="input w-full font-mono"
								disabled={submitting()}
								id="totp-setup-code"
								inputmode="numeric"
								maxlength={10}
								onInput={(event) => setCode(event.currentTarget.value)}
								placeholder={t("vault.totpCodePlaceholder")}
								type="text"
								value={code()}
							/>
						</Field>
						<Show when={error()}>
							{(message) => (
								<Notice
									title={t("vault.totpSetupFailed")}
									tone={NoticeTone.Error}
								>
									{message()}
								</Notice>
							)}
						</Show>
						<div class="flex justify-end">
							<button
								class="btn btn-primary btn-sm"
								disabled={submitting() || !code().trim()}
								type="submit"
							>
								{submitting()
									? t("vault.totpVerifying")
									: t("vault.totpVerifyAndEnable")}
							</button>
						</div>
					</form>
				)}
			</Match>
			<Match when={props.requireStepUp}>
				<div class="space-y-3">
					<StepUpVerifier
						busy={starting()}
						canUsePasskey={props.canUsePasskey}
						canUseTotp={false}
						onVerified={(token) => startSetup(token)}
						onVerifyPasskey={props.onVerifyPasskey}
						onVerifyTotp={props.onVerifyTotp}
					/>
					<Show when={error()}>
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
			</Match>
			<Match when={true}>
				<div class="space-y-3">
					<Show
						fallback={
							<p class="muted" role="status">
								{t("vault.totpLoading")}
							</p>
						}
						when={error()}
					>
						{(message) => (
							<Notice
								actions={
									<button
										class="btn btn-sm"
										onClick={() => void startSetup()}
										type="button"
									>
										{t("common.retry")}
									</button>
								}
								title={t("vault.totpSetupFailed")}
								tone={NoticeTone.Error}
							>
								{message()}
							</Notice>
						)}
					</Show>
				</div>
			</Match>
		</Switch>
	);
}
