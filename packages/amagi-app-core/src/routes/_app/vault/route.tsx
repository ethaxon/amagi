import KeyRound from "@lucide/solid/icons/key-round";
import LockKeyhole from "@lucide/solid/icons/lock-keyhole";
import Plus from "@lucide/solid/icons/plus";
import Settings2 from "@lucide/solid/icons/settings-2";
import ShieldCheck from "@lucide/solid/icons/shield-check";
import ShieldAlert from "@lucide/solid/icons/shield-exclamation-point";
import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query";
import {
	createFileRoute,
	Navigate,
	Outlet,
	useNavigate,
	useParams,
	useRouterState,
} from "@tanstack/solid-router";
import {
	createEffect,
	createMemo,
	createSignal,
	For,
	Match,
	Show,
	Switch,
} from "solid-js";
import { toast } from "solid-sonner";
import type {
	AppCoreTotpStatusView,
	AppCoreTotpVerifyInput,
	AppCoreVaultLibrarySummaryView,
	AppCoreWebAuthnCredentialView,
	AppCoreWebAuthnRpMode,
} from "../../../api-client";
import {
	AppCoreVaultErrorCode,
	apiAuditEventsQueryKey,
	apiErrorCode,
	apiTotpStatusQueryKey,
	apiVaultConfigQueryKey,
	apiVaultLibrariesQueryKey,
	apiVaultTreeQueryKey,
	apiWebAuthnCredentialsQueryKey,
	isVaultUnlockRequired,
} from "../../../api-client";
import { useVaultLibraries } from "../../../api-client/vault-queries";
import { useAppServices } from "../../../app";
import { Dialog, DialogClosedBy } from "../../../components/ui/dialog";
import { EmptyState } from "../../../components/ui/empty-state";
import { IconTile, IconTileTone } from "../../../components/ui/icon-tile";
import { Notice, NoticeTone } from "../../../components/ui/notice";
import { Page } from "../../../components/ui/page";
import { ReloadButton } from "../../../components/ui/reload-button";
import { useI18n } from "../../../i18n";
import { LockedVault } from "../-vault/locked-vault";
import { Passkeys } from "../-vault/passkeys";
import { RegisterPasskey } from "../-vault/register-passkey";
import { SetupTotp } from "../-vault/setup-totp";
import { TotpSection } from "../-vault/totp-section";
import { UnlockedStrip } from "../-vault/unlocked-strip";
import { browseSearchSchema } from "../libraries/-browse-location";
import { CreateLibraryForm } from "../libraries/-create-library-form";
import { LoadFailure } from "../libraries/-library-pane";
import { LibrarySettings } from "../libraries/-library-settings";
import { VaultAccessContext } from "./-access";

const TOTP_SESSION_REMINDER_KEY_PREFIX = "amagi.vault.totpReminderDismissed.";

const VAULT_PATH = "/vault/libraries/$vaultLibraryId/{-$folderId}";

/** Nothing under this page is ever kept for later. */
export const Route = createFileRoute("/_app/vault")({
	staticData: { privateView: true },
	validateSearch: browseSearchSchema,
	component: VaultRoute,
});

function VaultRoute() {
	const { t } = useI18n();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const services = useAppServices();
	const { apiClient: client, apiBaseUrl, selectedAuthSource } = services;
	const { webAuthn } = services;
	const hostConfig = services.hostConfig;

	const params = useParams({ strict: false });
	const search = Route.useSearch();
	const page = useRouterState({
		select: (state) => state.matches.at(-1)?.routeId,
	});
	const supported = webAuthn.isSupported();
	const pageOrigin = hostConfig.presentation.pageOrigin;
	const isExtensionOrigin = hostConfig.supportsExtensionRpMode;

	const creating = () => page() === "/_app/vault/libraries/new";
	const [createError, setCreateError] = createSignal<string | null>(null);
	const [registering, setRegistering] = createSignal(false);
	const [sidecarStepUpToken, setSidecarStepUpToken] = createSignal<
		string | null
	>(null);
	const [sidecarPromptOpen, setSidecarPromptOpen] = createSignal(false);
	const [settingUpTotp, setSettingUpTotp] = createSignal(false);
	const [totpSidecarMode, setTotpSidecarMode] = createSignal(false);
	const [sessionReminderOpen, setSessionReminderOpen] = createSignal(false);
	const showingSecurity = () => page() === "/_app/vault/security";
	const [managing, setManaging] = createSignal(false);

	const connectionOptions = createMemo(() => ({
		apiBaseUrl: apiBaseUrl(),
		selectedAuthSource: selectedAuthSource(),
	}));
	const vaultsKey = createMemo(() =>
		apiVaultLibrariesQueryKey(connectionOptions()),
	);
	const vaultConfigKey = createMemo(() =>
		apiVaultConfigQueryKey(connectionOptions()),
	);
	const credentialsKey = createMemo(() =>
		apiWebAuthnCredentialsQueryKey(connectionOptions()),
	);
	const totpKey = createMemo(() => apiTotpStatusQueryKey(connectionOptions()));
	const reminderSessionKey = createMemo(
		() =>
			`${TOTP_SESSION_REMINDER_KEY_PREFIX}${apiBaseUrl()}::${selectedAuthSource() ?? "none"}`,
	);

	const requireClient = () => {
		const activeClient = client();
		if (!activeClient) {
			throw new Error("API client is unavailable");
		}
		return activeClient;
	};

	const { query: vaultsQuery, libraries: vaults } = useVaultLibraries();
	const credentialsQuery = useQuery(() => {
		const activeClient = client();
		return {
			queryKey: credentialsKey(),
			queryFn: async () => {
				if (!activeClient) {
					throw new Error("API client is unavailable");
				}
				return activeClient.listWebAuthnCredentials(
					pageOrigin ? { origin: pageOrigin } : undefined,
				);
			},
			enabled: activeClient !== null,
		};
	});
	const totpQuery = useQuery(() => {
		const activeClient = client();
		return {
			queryKey: totpKey(),
			queryFn: async () => {
				if (!activeClient) {
					throw new Error("API client is unavailable");
				}
				return activeClient.getTotpStatus();
			},
			enabled: activeClient !== null,
		};
	});
	const vaultConfigQuery = useQuery(() => {
		const activeClient = client();
		return {
			queryKey: vaultConfigKey(),
			queryFn: async () => {
				if (!activeClient) {
					throw new Error("API client is unavailable");
				}
				return activeClient.getVaultConfig(
					pageOrigin ? { origin: pageOrigin } : undefined,
				);
			},
			enabled: activeClient !== null,
			staleTime: 5 * 60_000,
		};
	});

	const credentials = createMemo(() =>
		credentialsQuery.isSuccess ? (credentialsQuery.data ?? []) : [],
	);
	const totpStatus = createMemo<AppCoreTotpStatusView | null>(() =>
		totpQuery.isSuccess ? (totpQuery.data ?? null) : null,
	);
	const hasTotp = createMemo(() => totpStatus()?.enabled === true);
	// Optimistic until the config answers, so a slow or failed fetch never hides passkeys.
	const callerOriginAllowed = createMemo(
		() => vaultConfigQuery.data?.callerOriginAllowed ?? true,
	);
	const hasAvailablePasskey = createMemo(
		() =>
			supported &&
			callerOriginAllowed() &&
			(!credentialsQuery.isSuccess ||
				credentials().some((entry) => entry.availability?.available !== false)),
	);
	const canUsePasskey = createMemo(
		() =>
			supported &&
			callerOriginAllowed() &&
			credentials().some((entry) => entry.availability?.available !== false),
	);
	const passkeyWithoutTotp = createMemo(
		() =>
			credentialsQuery.isSuccess &&
			totpQuery.isSuccess &&
			credentials().length > 0 &&
			!hasTotp(),
	);

	// Every session, pop up a dismissible reminder when Passkey is enabled without TOTP.
	createEffect(
		() => (passkeyWithoutTotp() ? reminderSessionKey() : null),
		(storageKey) => {
			setSessionReminderOpen(false);
			if (!storageKey) return;
			let active = true;
			void services.storageService.session
				.getRaw(storageKey)
				.catch(() => null)
				.then((dismissed) => {
					if (active && !dismissed) setSessionReminderOpen(true);
				});
			return () => {
				active = false;
			};
		},
	);

	const dismissSessionReminder = () => {
		setSessionReminderOpen(false);
		void services.storageService.session
			.setRaw(reminderSessionKey(), "1")
			.catch(() => undefined);
	};

	const selectedVault = createMemo(
		() =>
			vaults().find((vault) => vault.id === params().vaultLibraryId) ?? null,
	);
	/** What the server said, unless its time has passed since. */
	const unlockedVault = createMemo(() => {
		const vault = selectedVault();
		return vault?.unlocked &&
			vault.unlockSessionId &&
			vault.expiresAt &&
			Temporal.Instant.from(vault.expiresAt).epochMilliseconds >
				Temporal.Now.instant().epochMilliseconds
			? {
					id: vault.id,
					unlockSessionId: vault.unlockSessionId,
					expiresAt: vault.expiresAt,
					authMethod: vault.authMethod,
				}
			: null;
	});

	const patchVault = (
		libraryId: string,
		patch:
			| Pick<AppCoreVaultLibrarySummaryView, "name" | "updatedAt">
			| import("../../../api-client").VaultAccess,
	) => {
		queryClient.setQueryData<AppCoreVaultLibrarySummaryView[]>(
			vaultsKey(),
			(current) =>
				current?.map((vault) =>
					vault.id === libraryId ? { ...vault, ...patch } : vault,
				),
		);
	};
	// Unmounts the pane, and with it goes everything read from the vault.
	const markLocked = async (libraryId: string) => {
		// A fetch in flight would hold the change back until the server answers.
		await queryClient.cancelQueries({ queryKey: vaultsKey(), exact: true });

		patchVault(libraryId, {
			unlocked: false,
			unlockSessionId: null,
			expiresAt: null,
			authMethod: null,
		});
	};
	const closeVault = async (libraryId: string) => {
		await markLocked(libraryId);
		const queryKey = apiVaultTreeQueryKey(connectionOptions(), libraryId);
		await queryClient.cancelQueries({ queryKey });
		queryClient.removeQueries({ queryKey });
	};
	const refreshActivity = () => {
		void queryClient.invalidateQueries({
			queryKey: apiAuditEventsQueryKey(connectionOptions()),
		});
	};

	const createMutation = useMutation(() => ({
		mutationFn: async (name: string) =>
			requireClient().createVaultLibrary({ name }),
		onSuccess: (created) => {
			queryClient.setQueryData<AppCoreVaultLibrarySummaryView[]>(
				vaultsKey(),
				(current = []) => [...current, created],
			);
			toast.success(t("vault.createdVaultName", { name: created.name }));
		},
		onSettled: refreshActivity,
	}));
	const registerMutation = useMutation(() => ({
		mutationFn: async (input: {
			nickname: string;
			stepUpToken?: string;
			rpMode?: AppCoreWebAuthnRpMode;
		}) => {
			const activeClient = requireClient();
			const named = input.nickname ? { nickname: input.nickname } : {};
			const { challengeId, publicKey } =
				await activeClient.startWebAuthnRegistration({
					...named,
					...(input.stepUpToken ? { stepUpToken: input.stepUpToken } : {}),
					...(input.rpMode ? { rpMode: input.rpMode } : {}),
				});
			const credential = await webAuthn.createCredential(publicKey);
			return activeClient.finishWebAuthnRegistration({
				challengeId,
				...named,
				credential,
			});
		},
		onSuccess: (registered) => {
			queryClient.setQueryData<AppCoreWebAuthnCredentialView[]>(
				credentialsKey(),
				(current = []) => [registered, ...current],
			);
			toast.success(t("vault.passkeyRegistered"));
		},
		onSettled: refreshActivity,
	}));
	const stepUpMutation = useMutation(() => ({
		mutationFn: async () => {
			const activeClient = requireClient();
			const { challengeId, publicKey } =
				await activeClient.startWebAuthnStepUp();
			const credential = await webAuthn.getCredential(publicKey);
			return activeClient.finishWebAuthnStepUp({ challengeId, credential });
		},
		onError: (error) => {
			if (apiErrorCode(error) === AppCoreVaultErrorCode.PasskeyRequired) {
				void queryClient.invalidateQueries({ queryKey: credentialsKey() });
			}
		},
		onSettled: refreshActivity,
	}));
	const totpStepUpMutation = useMutation(() => ({
		mutationFn: async (input: AppCoreTotpVerifyInput) =>
			requireClient().totpStepUp(input),
		onSuccess: (result) => {
			queryClient.setQueryData<AppCoreTotpStatusView>(totpKey(), (current) =>
				current
					? {
							...current,
							recoveryCodesRemaining: result.recoveryCodesRemaining,
						}
					: current,
			);
		},
		onSettled: refreshActivity,
	}));
	const deleteMutation = useMutation(() => ({
		mutationFn: async (input: { credentialId: string; stepUpToken: string }) =>
			requireClient().deleteWebAuthnCredential(input.credentialId, {
				stepUpToken: input.stepUpToken,
			}),
		onSuccess: ({ id }) => {
			queryClient.setQueryData<AppCoreWebAuthnCredentialView[]>(
				credentialsKey(),
				(current) => current?.filter((entry) => entry.id !== id),
			);
			toast.success(t("vault.passkeyDeleted"));
		},
		onError: (error) => {
			if (apiErrorCode(error) === "credential_not_found") {
				void queryClient.invalidateQueries({ queryKey: credentialsKey() });
			}
		},
		onSettled: refreshActivity,
	}));
	const startTotpSetupMutation = useMutation(() => ({
		mutationFn: async (stepUpToken?: string) =>
			requireClient().startTotpSetup(stepUpToken ? { stepUpToken } : undefined),
	}));
	const finishTotpSetupMutation = useMutation(() => ({
		mutationFn: async (input: { setupId: string; code: string }) =>
			requireClient().finishTotpSetup(input),
		onSuccess: (result) => {
			queryClient.setQueryData<AppCoreTotpStatusView>(totpKey(), result.status);
			toast.success(t("vault.totpEnabledToast"));
		},
		onSettled: refreshActivity,
	}));
	const regenerateRecoveryMutation = useMutation(() => ({
		mutationFn: async (stepUpToken: string) =>
			requireClient().regenerateTotpRecoveryCodes({ stepUpToken }),
		onSuccess: (result) => {
			queryClient.setQueryData<AppCoreTotpStatusView>(totpKey(), (current) =>
				current
					? {
							...current,
							recoveryCodesRemaining: result.recoveryCodesRemaining,
							recoveryCodesTotal: result.recoveryCodesTotal,
						}
					: current,
			);
			toast.success(t("vault.totpRecoveryRegeneratedToast"));
		},
		onSettled: refreshActivity,
	}));
	const disableTotpMutation = useMutation(() => ({
		mutationFn: async (stepUpToken: string) =>
			requireClient().disableTotp({ stepUpToken }),
		onSuccess: () => {
			queryClient.setQueryData<AppCoreTotpStatusView>(totpKey(), {
				enabled: false,
				createdAt: null,
				lastUsedAt: null,
				recoveryCodesRemaining: 0,
				recoveryCodesTotal: 0,
			});
			toast.success(t("vault.totpDisabled"));
		},
		onSettled: refreshActivity,
	}));
	const unlockMutation = useMutation(() => ({
		mutationFn: async (libraryId: string) => {
			const activeClient = requireClient();
			const { challengeId, publicKey } =
				await activeClient.startVaultUnlock(libraryId);
			const credential = await webAuthn.getCredential(publicKey);
			return activeClient.finishVaultUnlock({
				libraryId,
				input: { challengeId, credential },
			});
		},
		onSuccess: (session) => {
			patchVault(session.libraryId, {
				unlocked: true,
				unlockSessionId: session.unlockSessionId,
				expiresAt: session.expiresAt,
				authMethod: session.authMethod,
			});
		},
		onError: (error) => {
			if (apiErrorCode(error) === AppCoreVaultErrorCode.PasskeyRequired) {
				void queryClient.invalidateQueries({ queryKey: credentialsKey() });
			}
		},
		onSettled: refreshActivity,
	}));
	const unlockTotpMutation = useMutation(() => ({
		mutationFn: async (options: {
			libraryId: string;
			input: AppCoreTotpVerifyInput;
		}) => requireClient().unlockVaultWithTotp(options),
		onSuccess: (session) => {
			patchVault(session.libraryId, {
				unlocked: true,
				unlockSessionId: session.unlockSessionId,
				expiresAt: session.expiresAt,
				authMethod: session.authMethod,
			});
			if (session.authMethod === "recovery_code") {
				void queryClient.invalidateQueries({ queryKey: totpKey() });
			}
		},
		onSettled: refreshActivity,
	}));
	const lockMutation = useMutation(() => ({
		mutationFn: async (libraryId: string) =>
			requireClient().lockVaultLibrary(libraryId),
		onSuccess: ({ libraryId }) => {
			void closeVault(libraryId);
		},
		onError: (error) => {
			toast.error(t("vault.theVaultWasNotLocked"), {
				description: error instanceof Error ? error.message : String(error),
			});
		},
		onSettled: refreshActivity,
	}));

	const renameMutation = useMutation(() => ({
		mutationFn: async (input: { libraryId: string; name: string }) =>
			requireClient().vaultLibraries.updateLibrary(input.libraryId, {
				name: input.name,
			}),
		onSuccess: (renamed) => {
			patchVault(renamed.id, {
				name: renamed.name,
				updatedAt: renamed.updatedAt,
			});
			toast.success(t("vault.renamedTheVaultToName", { name: renamed.name }));
			void queryClient.invalidateQueries({
				queryKey: apiVaultTreeQueryKey(connectionOptions(), renamed.id),
			});
		},
		onError: (error, { libraryId }) => {
			if (isVaultUnlockRequired(error)) {
				void markLocked(libraryId);
			}
		},
		onSettled: refreshActivity,
	}));
	const deleteVaultMutation = useMutation(() => ({
		mutationFn: async (libraryId: string) =>
			requireClient().vaultLibraries.deleteLibrary(libraryId),
		onError: (error, libraryId) => {
			if (isVaultUnlockRequired(error)) {
				void markLocked(libraryId);
			}
		},
		onSettled: refreshActivity,
	}));
	const deleteVault = async (libraryId: string) => {
		await deleteVaultMutation.mutate(libraryId);
		await closeVault(libraryId);
		queryClient.setQueryData<AppCoreVaultLibrarySummaryView[]>(
			vaultsKey(),
			(current) => current?.filter((vault) => vault.id !== libraryId),
		);
		toast.success(t("vault.vaultDeleted"));
		await navigate({ replace: true, to: "/vault" });
	};

	const createVault = (name: string) => {
		setCreateError(null);
		createMutation.mutate(name).then(
			(created) => {
				void navigate({
					replace: true,
					params: { vaultLibraryId: created.id, folderId: undefined },
					to: VAULT_PATH,
				});
			},
			(error) =>
				setCreateError(error instanceof Error ? error.message : String(error)),
		);
	};

	const dashboardOrigin = createMemo(() => {
		const origin = vaultConfigQuery.data?.origin?.trim();
		return origin && URL.canParse(origin) ? origin : null;
	});
	const dashboardVaultUrl = createMemo(() => {
		const origin = dashboardOrigin();
		if (!origin) {
			return null;
		}
		const vaultId = selectedVault()?.id;
		return new URL(
			vaultId ? `/vault/libraries/${encodeURIComponent(vaultId)}` : "/vault",
			origin,
		).toString();
	});
	const openDashboardVault = () => {
		const url = dashboardVaultUrl();
		if (!url) {
			return;
		}
		void hostConfig.openExternalUrl(url);
	};
	const refreshVaultStatus = () => {
		void vaultsQuery.refetch();
		void credentialsQuery.refetch();
		void totpQuery.refetch();
	};

	/** Starts Passkey registration; when TOTP is not yet enabled, opens the sidecar prompt first. */
	const beginPasskeyRegistration = () => {
		setSidecarStepUpToken(null);
		if (totpQuery.isSuccess && !hasTotp()) {
			setSidecarPromptOpen(true);
			return;
		}
		setRegistering(true);
	};

	const openTotpSetup = (sidecar = false) => {
		setTotpSidecarMode(sidecar);
		setSettingUpTotp(true);
	};

	const verifyPasskeyStepUp = async () =>
		(await stepUpMutation.mutate()).stepUpToken;
	const verifyTotpStepUp = async (input: AppCoreTotpVerifyInput) =>
		(await totpStepUpMutation.mutate(input)).stepUpToken;

	const recommendationBanner = () => (
		<Show when={passkeyWithoutTotp()}>
			<div>
				<Notice
					actions={
						<button
							class="btn btn-primary btn-sm"
							onClick={() => openTotpSetup(false)}
							type="button"
						>
							<ShieldCheck aria-hidden="true" class="size-4" />
							{t("vault.recommendTotpAction")}
						</button>
					}
					title={t("vault.recommendTotpBannerTitle")}
					tone={NoticeTone.Warning}
				>
					{t("vault.recommendTotpBannerBody")}
				</Notice>
			</div>
		</Show>
	);

	const securitySections = () => (
		<>
			{recommendationBanner()}
			<Passkeys
				canUsePasskey={canUsePasskey()}
				canUseTotp={hasTotp()}
				checksElsewhere={hostConfig.passkeyChecksElsewhere ?? false}
				callerOriginAllowed={callerOriginAllowed()}
				credentials={credentials()}
				dashboardVaultUrl={dashboardVaultUrl()}
				error={credentialsQuery.error?.message ?? null}
				loading={credentialsQuery.isLoading}
				onDelete={async (credentialId, stepUpToken) => {
					await deleteMutation.mutate({ credentialId, stepUpToken });
				}}
				onOpenDashboard={openDashboardVault}
				onRegister={beginPasskeyRegistration}
				onRetry={() => void credentialsQuery.refetch()}
				onVerify={verifyPasskeyStepUp}
				onVerifyTotp={verifyTotpStepUp}
				supported={supported}
			/>
			<TotpSection
				canUsePasskey={canUsePasskey()}
				error={totpQuery.error?.message ?? null}
				hasPasskeys={credentials().length > 0}
				loading={totpQuery.isLoading}
				onDisable={async (stepUpToken) => {
					await disableTotpMutation.mutate(stepUpToken);
				}}
				onRegenerateRecoveryCodes={(stepUpToken) =>
					regenerateRecoveryMutation.mutate(stepUpToken)
				}
				onRetry={() => void totpQuery.refetch()}
				onSetup={() => openTotpSetup(false)}
				onVerifyPasskey={verifyPasskeyStepUp}
				onVerifyTotp={verifyTotpStepUp}
				status={totpStatus()}
			/>
		</>
	);

	return (
		<Page
			actions={
				<ReloadButton
					busy={
						vaultsQuery.isFetching ||
						credentialsQuery.isFetching ||
						totpQuery.isFetching
					}
					onReload={refreshVaultStatus}
				/>
			}
			context={
				<div class="cluster flex-1">
					<Show when={vaults().length > 0}>
						<label class="sr-only" for="vault-switcher">
							{t("vault.vaultLibrary")}
						</label>
						<select
							class="select select-sm w-full max-w-72"
							id="vault-switcher"
							onChange={(event) =>
								void navigate({
									params: {
										vaultLibraryId: event.currentTarget.value,
										folderId: undefined,
									},
									to: VAULT_PATH,
								})
							}
							value={selectedVault()?.id ?? ""}
						>
							<For each={vaults()} keyed={(vault) => vault.id}>
								{(vault) => <option value={vault().id}>{vault().name}</option>}
							</For>
						</select>
					</Show>
					<Show when={unlockedVault() || showingSecurity()}>
						<button
							aria-label={t("vault.vaultSecurity")}
							aria-pressed={showingSecurity() ? "true" : "false"}
							class={[
								"btn btn-square btn-sm",
								showingSecurity() ? "btn-tint" : "btn-ghost",
							]}
							onClick={() =>
								void navigate({
									to: showingSecurity()
										? "/vault/libraries"
										: "/vault/security",
								})
							}
							title={
								showingSecurity()
									? t("vault.backToTheVault")
									: t("vault.vaultSecurity")
							}
							type="button"
						>
							<KeyRound aria-hidden="true" class="size-4" />
						</button>
						<Show when={unlockedVault()}>
							<button
								aria-label={t("common.vaultSettings")}
								class="btn btn-ghost btn-square btn-sm"
								onClick={() => setManaging(true)}
								title={t("vault.renameOrDeleteThisVault")}
								type="button"
							>
								<Settings2 aria-hidden="true" class="size-4" />
							</button>
						</Show>
					</Show>
					<Show when={vaults().length > 0}>
						<button
							aria-label={t("vault.newVault")}
							class="btn btn-ghost btn-sm"
							onClick={() => void navigate({ to: "/vault/libraries/new" })}
							type="button"
						>
							<Plus aria-hidden="true" class="size-4" />
							<span class="hidden @min-[40rem]/page:inline">
								{t("vault.newVault")}
							</span>
						</button>
					</Show>
				</div>
			}
			hideTitleWhenNarrow={vaults().length > 0}
			layout="fill"
			title={t("common.vault")}
		>
			<Switch>
				<Match when={vaultsQuery.error}>
					{(error) => (
						<LoadFailure
							message={error().message}
							onRetry={() => void vaultsQuery.refetch()}
							title={t("vault.vaultsCouldNotBeLoaded")}
						/>
					)}
				</Match>
				<Match when={vaultsQuery.isLoading}>
					<p class="muted page-gutter" role="status">
						{t("vault.loadingVaults")}
					</p>
				</Match>
				<Match when={showingSecurity()}>
					<div class="h-full overflow-y-auto">
						<div class="max-w-4xl form-stack page-gutter page-sections">
							{securitySections()}
						</div>
					</div>
				</Match>
				<Match when={creating()}>
					<Outlet />
				</Match>
				{/* The list could not be read on the way in, and now has been. */}
				<Match when={!params().vaultLibraryId && vaults().length > 0}>
					<Navigate replace search={search()} to="/vault" />
				</Match>
				<Match when={params().vaultLibraryId && !selectedVault()}>
					<p class="page-gutter" role="alert">
						{t("shell.pageNotFound")}
					</p>
				</Match>
				<Match when={unlockedVault()}>
					{(vault) => (
						<div class="flex h-full flex-col">
							<UnlockedStrip
								authMethod={vault().authMethod}
								busy={lockMutation.isPending}
								expiresAt={vault().expiresAt}
								onExpire={() => {
									void closeVault(vault().id);
								}}
								onLock={() =>
									void lockMutation.mutate(vault().id).catch(() => undefined)
								}
							/>
							<div class="min-h-0 flex-1">
								<Show keyed when={vault().unlockSessionId}>
									{(unlockSessionId) => (
										<VaultAccessContext
											value={{
												unlockSessionId,
												onUnlockRequired: (id) => void markLocked(id),
											}}
										>
											<Outlet />
										</VaultAccessContext>
									)}
								</Show>
							</div>
						</div>
					)}
				</Match>
				<Match when={vaultsQuery.isSuccess}>
					<div class="h-full overflow-y-auto">
						{/* Opening the vault leads; keeping its keys in order comes second. */}
						<div class="page-columns page-gutter page-sections">
							<Show
								fallback={
									<EmptyState
										actions={
											<button
												class="btn btn-primary"
												onClick={() =>
													void navigate({ to: "/vault/libraries/new" })
												}
												type="button"
											>
												{t("vault.newVault")}
											</button>
										}
										icon={<LockKeyhole />}
										title={t("vault.lockedRoomLinksKeepYourself")}
									>
										{t("vault.vaultLibraryOnlyOpensPasskey")}
									</EmptyState>
								}
								when={selectedVault()?.id}
								keyed
							>
								{(libraryId) => (
									<LockedVault
										callerOriginAllowed={callerOriginAllowed()}
										checksElsewhere={hostConfig.passkeyChecksElsewhere ?? false}
										dashboardVaultUrl={dashboardVaultUrl()}
										hasAnyPasskey={credentials().length > 0}
										hasAvailablePasskey={hasAvailablePasskey()}
										hasTotp={hasTotp()}
										name={selectedVault()?.name ?? ""}
										onOpenDashboard={openDashboardVault}
										onRefreshStatus={refreshVaultStatus}
										onRegister={beginPasskeyRegistration}
										onSetupTotp={() => openTotpSetup(false)}
										onUnlockPasskey={async () => {
											await unlockMutation.mutate(libraryId);
										}}
										onUnlockTotp={async (input) => {
											await unlockTotpMutation.mutate({ libraryId, input });
										}}
										refreshing={
											vaultsQuery.isFetching ||
											credentialsQuery.isFetching ||
											totpQuery.isFetching
										}
										supported={supported}
										withoutAnyFactor={
											credentialsQuery.isSuccess &&
											totpQuery.isSuccess &&
											credentials().length === 0 &&
											!hasTotp()
										}
									/>
								)}
							</Show>
							<div class="form-stack">{securitySections()}</div>
						</div>
					</div>
				</Match>
			</Switch>
			<Show when={selectedVault()}>
				{(vault) => (
					<LibrarySettings
						lastNormal={false}
						library={vault()}
						onClose={() => setManaging(false)}
						onDelete={deleteVault}
						onRename={async (libraryId, name) => {
							await renameMutation.mutate({ libraryId, name });
							setManaging(false);
						}}
						open={managing()}
					/>
				)}
			</Show>
			<Dialog
				closedBy={DialogClosedBy.CloseRequest}
				onClose={() => {
					if (creating())
						void navigate({ replace: true, to: "/vault/libraries" });
					setCreateError(null);
				}}
				open={creating()}
				title={t("vault.newVault")}
			>
				<CreateLibraryForm
					busy={createMutation.isPending}
					error={createError()}
					hint={t("vault.privateLibraryOwnOpensOnly")}
					label={t("common.vaultName")}
					onCreate={createVault}
					submitLabel={t("vault.createVault")}
				/>
			</Dialog>
			<Dialog
				closedBy={DialogClosedBy.CloseRequest}
				icon={
					<IconTile tone={IconTileTone.Brass}>
						<ShieldAlert />
					</IconTile>
				}
				onClose={() => setSidecarPromptOpen(false)}
				open={sidecarPromptOpen()}
				title={t("vault.sidecarTitle")}
			>
				<p class="muted text-[0.875rem]">{t("vault.sidecarBody")}</p>
				<div class="mt-4 flex flex-col gap-2">
					<button
						class="btn btn-primary btn-sm w-full"
						onClick={() => {
							setSidecarPromptOpen(false);
							openTotpSetup(true);
						}}
						type="button"
					>
						<ShieldCheck aria-hidden="true" class="size-4" />
						{t("vault.sidecarSetupTotpFirst")}
					</button>
					<button
						class="btn btn-tint btn-sm w-full"
						onClick={() => {
							setSidecarPromptOpen(false);
							setRegistering(true);
						}}
						type="button"
					>
						{t("vault.sidecarSkipToPasskey")}
					</button>
					<button
						class="btn btn-ghost btn-sm w-full"
						onClick={() => setSidecarPromptOpen(false)}
						type="button"
					>
						{t("common.cancel")}
					</button>
				</div>
			</Dialog>
			<Dialog
				closedBy={DialogClosedBy.CloseRequest}
				icon={
					<IconTile tone={IconTileTone.Brass}>
						<ShieldAlert />
					</IconTile>
				}
				onClose={dismissSessionReminder}
				open={sessionReminderOpen()}
				title={t("vault.sessionReminderTitle")}
			>
				<p class="muted text-[0.875rem]">{t("vault.sessionReminderBody")}</p>
				<div class="mt-4 dialog-actions">
					<button
						class="btn btn-ghost btn-sm"
						onClick={dismissSessionReminder}
						type="button"
					>
						{t("vault.sessionReminderDismiss")}
					</button>
					<button
						class="btn btn-primary btn-sm"
						onClick={() => {
							dismissSessionReminder();
							openTotpSetup(false);
						}}
						type="button"
					>
						<ShieldCheck aria-hidden="true" class="size-4" />
						{t("vault.recommendTotpAction")}
					</button>
				</div>
			</Dialog>
			<Dialog
				closedBy={DialogClosedBy.None}
				onClose={() => {
					setSettingUpTotp(false);
					setTotpSidecarMode(false);
				}}
				open={settingUpTotp()}
				title={t("vault.totpSetupTitle")}
			>
				<SetupTotp
					canUsePasskey={hasAvailablePasskey()}
					onComplete={(result) => {
						const continueToPasskey = totpSidecarMode();
						setSettingUpTotp(false);
						setTotpSidecarMode(false);
						if (continueToPasskey) {
							setSidecarStepUpToken(result.stepUpToken);
							setRegistering(true);
						}
					}}
					onFinish={(input) => finishTotpSetupMutation.mutate(input)}
					onStart={(stepUpToken) => startTotpSetupMutation.mutate(stepUpToken)}
					onVerifyPasskey={verifyPasskeyStepUp}
					onVerifyTotp={verifyTotpStepUp}
					requireStepUp={credentials().length > 0}
					sidecarForPasskey={totpSidecarMode()}
				/>
			</Dialog>
			<Dialog
				closedBy={DialogClosedBy.CloseRequest}
				onClose={() => {
					setRegistering(false);
					setSidecarStepUpToken(null);
				}}
				open={registering()}
				title={t("vault.registerAPasskey")}
			>
				<RegisterPasskey
					canUsePasskey={hasAvailablePasskey()}
					canUseTotp={hasTotp()}
					dashboardOrigin={dashboardOrigin()}
					initialStepUpToken={sidecarStepUpToken()}
					isExtensionOrigin={isExtensionOrigin}
					onRegister={async (input) => {
						await registerMutation.mutate(input);
						setRegistering(false);
						setSidecarStepUpToken(null);
					}}
					onVerify={verifyPasskeyStepUp}
					onVerifyTotp={verifyTotpStepUp}
					verifyFirst={credentials().length > 0 || hasTotp()}
				/>
			</Dialog>
		</Page>
	);
}
