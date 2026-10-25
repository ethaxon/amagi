import Check from "@lucide/solid/icons/check";
import type { JSX } from "@solidjs/web";
import { Link, Navigate } from "@tanstack/solid-router";
import { createMemo, For, Match, Show, Switch } from "solid-js";
import { toast } from "solid-sonner";
import { useAppServices } from "../app";

import { Notice, NoticeTone } from "../components/ui/notice";
import { Page } from "../components/ui/page";
import { useI18n } from "../i18n";
import { ConnectionStatus } from "../server-connection";
import { isConnectionConfigured } from "../server-connection/settings";
import { connectionStatusLabel } from "../server-connection/status-labels";
import type { ClientSettings } from "../settings";

export type WelcomeState =
	| "needs-configuration"
	| "needs-login"
	| "authenticated";

export function resolveWelcomeState(options: {
	authenticated: boolean;
	settings: Pick<ClientSettings, "apiBaseUrl" | "enabledAuthSources">;
	connectionStatus: ConnectionStatus;
}): WelcomeState {
	if (options.authenticated) {
		return "authenticated";
	}
	if (
		!isConnectionConfigured(options.settings) ||
		options.connectionStatus !== ConnectionStatus.Reachable
	) {
		return "needs-configuration";
	}
	return "needs-login";
}

export function WelcomeRouteComponent() {
	const { t } = useI18n();
	const {
		hostConfig,
		auth: authService,
		currentSettings: settings,
		connectionSnapshot,
		isAuthenticated: authenticated,
	} = useAppServices();

	const state = createMemo(() =>
		resolveWelcomeState({
			authenticated: authenticated(),
			settings: settings(),
			connectionStatus: connectionSnapshot().connectionStatus,
		}),
	);
	const serverReachable = createMemo(
		() => connectionSnapshot().connectionStatus === ConnectionStatus.Reachable,
	);
	const serverName = createMemo(() => settings().apiBaseUrl.trim());

	const loginSources = createMemo(() => {
		const enabledSources = settings().enabledAuthSources;
		return (connectionSnapshot().meta?.oidcSources ?? []).filter((source) =>
			enabledSources.includes(source.source),
		);
	});

	return (
		<Show
			fallback={
				<Page title={t("common.welcome")}>
					<div class="mx-auto flex min-h-full max-w-lg flex-col justify-center px-4 pb-10 @min-[40rem]/page:pb-24">
						<div class="surface p-6 @min-[40rem]/page:p-9">
							<h2 class="serif text-balance text-[1.625rem] leading-tight @min-[40rem]/page:text-[1.875rem]">
								{state() === "needs-login"
									? t("welcome.signInToYourBookmarks")
									: t("welcome.connectAmagiToYourServer")}
							</h2>
							<p class="muted mt-2">{t("welcome.bookmarksLiveOnOwnServer")}</p>
							<ol class="mt-7 -mb-6">
								<Step
									current={!serverReachable()}
									done={serverReachable()}
									title={t("common.server")}
								>
									<Show
										fallback={
											<>
												<p class="muted break-words">
													{serverName()
														? t(
																connectionStatusLabel(
																	connectionSnapshot().connectionStatus,
																),
															)
														: t("welcome.enterAddressAmagiServerCheck")}
												</p>
												<Show
													when={
														serverName() &&
														connectionSnapshot().connectionMessage
													}
												>
													{(message) => (
														<div class="mt-2">
															<Notice tone={NoticeTone.Error}>
																{message()}
															</Notice>
														</div>
													)}
												</Show>
												<div class="mt-3">
													<Link class="btn btn-primary" to="/client-settings">
														{t("welcome.openClientSettings")}
													</Link>
												</div>
											</>
										}
										when={serverReachable()}
									>
										<p class="muted break-all font-mono text-[0.8125rem]">
											{serverName()}
										</p>
									</Show>
								</Step>
								<Step current={serverReachable()} title={t("common.signIn")}>
									<Switch
										fallback={
											<p class="muted">
												{t("welcome.availableOnceTheServerAnswers")}
											</p>
										}
									>
										<Match
											when={serverReachable() && loginSources().length === 0}
										>
											<p class="muted">
												{t("welcome.noEnabledAuthSourceMatches")}
											</p>
											<div class="mt-3">
												<Link class="btn btn-primary" to="/client-settings">
													{t("welcome.chooseSignInSources")}
												</Link>
											</div>
										</Match>
										<Match when={state() === "needs-login"}>
											<div class="flex flex-col items-start gap-2">
												<For each={loginSources()}>
													{(source, index) => (
														<button
															class={["btn", { "btn-primary": index() === 0 }]}
															onClick={() => {
																void authService
																	.login(source.source)
																	.catch((error: unknown) => {
																		toast.error(t("spokes.signInFailed"), {
																			description:
																				error instanceof Error
																					? error.message
																					: String(error),
																		});
																	});
															}}
															type="button"
														>
															{t("welcome.continueWithSource", {
																source: source.displayName,
															})}
														</button>
													)}
												</For>
											</div>
											<p class="mt-4">
												<Link class="text-link" to="/client-settings">
													{t("welcome.needMoreSettings")}
												</Link>
											</p>
										</Match>
									</Switch>
								</Step>
							</ol>
						</div>
					</div>
				</Page>
			}
			when={authenticated()}
		>
			<Navigate replace to={hostConfig.authenticatedHomePath} />
		</Show>
	);
}

function Step(props: {
	title: string;
	done?: boolean;
	current?: boolean;
	children?: JSX.Element;
}) {
	const { t } = useI18n();
	return (
		<li class="welcome-step flex gap-4">
			<span
				aria-hidden="true"
				class={[
					"flex size-5 flex-none items-center justify-center rounded-full border",
					props.done
						? "border-ring bg-ring text-secondary-content"
						: "border-ink-muted",
				]}
			>
				<Show when={props.done}>
					<Check class="size-3.5" />
				</Show>
			</span>
			<div
				aria-current={props.current ? "step" : undefined}
				class="min-w-0 flex-1 pb-6"
			>
				<h3 class="font-semibold">
					{props.title}
					<Show when={props.done}>
						<span class="sr-only"> {t("common.done")}</span>
					</Show>
				</h3>
				<div class="mt-1">{props.children}</div>
			</div>
		</li>
	);
}
