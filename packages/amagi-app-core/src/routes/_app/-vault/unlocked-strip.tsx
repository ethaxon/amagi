import ShieldCheck from "@lucide/solid/icons/shield-check";
import { createMemo, createSignal, onSettled, Show } from "solid-js";
import { useI18n } from "../../../i18n";

/** An open vault's state: how long it stays open, and the way to close it now. */
export function UnlockedStrip(props: {
	expiresAt: string;
	authMethod: string | null;
	busy: boolean;
	onExpire: () => void;
	onLock: () => void;
}) {
	const { t } = useI18n();
	const [now, setNow] = createSignal(Temporal.Now.instant().epochMilliseconds);
	const expiresAt = () =>
		Temporal.Instant.from(props.expiresAt).epochMilliseconds;
	const remaining = createMemo(() => {
		const seconds = Math.max(0, Math.ceil((expiresAt() - now()) / 1000));
		return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
	});
	const methodLabel = createMemo(() => {
		if (props.authMethod === "webauthn") {
			return t("vault.withAPasskey");
		}
		if (props.authMethod === "totp") {
			return t("vault.withTotp");
		}
		if (props.authMethod === "recovery_code") {
			return t("vault.withRecoveryCode");
		}
		return null;
	});

	onSettled(() => {
		const timer = setInterval(() => {
			const current = Temporal.Now.instant().epochMilliseconds;
			setNow(current);
			if (current >= expiresAt()) {
				clearInterval(timer);
				props.onExpire();
			}
		}, 1000);
		return () => {
			clearInterval(timer);
		};
	});

	return (
		<section
			aria-label={t("vault.unlockedVault")}
			class="mx-4 mb-3 flex flex-none items-center gap-3 rounded-field bg-wash-seafoam px-3 py-2 @min-[40rem]/page:mx-6"
		>
			<span class="flex-none text-secondary">
				<ShieldCheck aria-hidden="true" class="size-[1.125rem]" />
			</span>
			<p class="min-w-0 flex-1">
				<span class="font-semibold">{t("vault.unlocked")}</span>
				<Show when={methodLabel()}>
					{(label) => (
						<span class="hidden @min-[30rem]/page:inline"> {label()}</span>
					)}
				</Show>
				<span class="ml-2 whitespace-nowrap text-[0.8125rem]">
					{t("vault.locksIn")}{" "}
					<span class="tabular-nums" role="timer">
						{remaining()}
					</span>
				</span>
			</p>
			<button
				class="btn btn-sm flex-none"
				disabled={props.busy}
				onClick={() => props.onLock()}
				type="button"
			>
				{t("vault.lockNow")}
			</button>
		</section>
	);
}
