import Command from "@lucide/solid/icons/command";
import Ellipsis from "@lucide/solid/icons/ellipsis";
import ExternalLink from "@lucide/solid/icons/external-link";
import type { JSX } from "@solidjs/web";
import { Link, useLocation, useNavigate } from "@tanstack/solid-router";
import {
	createEffect,
	createMemo,
	createSignal,
	For,
	Loading,
	lazy,
	onSettled,
	Show,
	untrack,
} from "solid-js";
import { useAppServices } from "../../app";

import { ClientTheme } from "../../appearance";

import { useI18n } from "../../i18n";
import { resolveClientLocale } from "../../i18n/locale";

import {
	connectionStatusLabel,
	connectionStatusTone,
} from "../../server-connection/status-labels";

import { IconTile } from "../ui/icon-tile";
import { StatusText, StatusTone } from "../ui/status-text";
import { Brand } from "./brand";
import {
	CompactPlacement,
	NavigationGroup,
	type NavigationItem,
	visibleNavigation,
} from "./navigation";
import { SEARCH_INPUT_ID } from "./search-input-id";

const CommandPalette = lazy(() => import("./command-palette"), {
	export: "CommandPalette",
});

export function AppLayout(props: { children?: JSX.Element }) {
	const { t } = useI18n();
	const {
		hostConfig,
		connectionSnapshot,
		currentSettings: settings,
		isAuthenticated: authenticated,
	} = useAppServices();
	const location = useLocation();
	const navigate = useNavigate();
	const [commanding, setCommanding] = createSignal(false);
	let shell!: HTMLDivElement;
	let moreMenu: HTMLElement | undefined;

	const activeSessionDisplayName = createMemo(() => {
		if (!authenticated()) {
			return null;
		}
		const currentSettings = settings();
		return (
			connectionSnapshot().meta?.oidcSources.find(
				(entry) => entry.source === currentSettings.selectedAuthSource,
			)?.displayName ?? currentSettings.selectedAuthSource
		);
	});

	const navigation = createMemo(() => visibleNavigation(authenticated()));
	const leadItems = createMemo(() =>
		navigation().filter(
			(item) =>
				item.group === NavigationGroup.Entry ||
				item.group === NavigationGroup.Work,
		),
	);
	const clientItems = createMemo(() =>
		navigation().filter((item) => item.group === NavigationGroup.Client),
	);
	const tabItems = createMemo(() =>
		navigation().filter(
			(item) => (item.compact ?? CompactPlacement.Tab) === CompactPlacement.Tab,
		),
	);
	const moreItems = createMemo(() =>
		navigation().filter((item) => item.compact === CompactPlacement.More),
	);
	const stripItems = createMemo(() =>
		navigation().filter((item) => item.compact === CompactPlacement.Strip),
	);
	const serverLabel = createMemo(() => {
		const apiBaseUrl = settings().apiBaseUrl;
		return URL.canParse(apiBaseUrl)
			? new URL(apiBaseUrl).host
			: t("shell.noServerConfigured");
	});

	function isCurrent(to: string): boolean {
		const pathname = location().pathname;
		return pathname === to || pathname.startsWith(`${to}/`);
	}

	createEffect(
		() => {
			const { locale, theme, density } = settings();
			return { locale, theme, density };
		},
		({ locale, theme, density }) => {
			const root = shell.ownerDocument.documentElement;
			root.lang = resolveClientLocale({
				locale,
				preferredLanguages: hostConfig.presentation.languages,
			});
			root.dataset.density = density;
			if (theme === ClientTheme.System) {
				// Unset, the stylesheet follows the system.
				delete root.dataset.theme;
			} else {
				root.dataset.theme =
					theme === ClientTheme.Dark ? "amagi-dark" : "amagi";
			}
		},
	);

	onSettled(() => {
		const document = shell.ownerDocument;
		const onKeyDown = (event: KeyboardEvent) => {
			const typing =
				event.target instanceof HTMLElement &&
				event.target.closest("input, textarea, select, [contenteditable]") !==
					null;
			const commandK =
				event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey);
			const slash =
				event.key === "/" && !typing && !event.metaKey && !event.ctrlKey;
			if (commandK && untrack(commanding)) {
				event.preventDefault();
				setCommanding(false);
				return;
			}
			if (
				(!commandK && !slash) ||
				document.querySelector("dialog[open]") ||
				(slash && !authenticated())
			) {
				return;
			}
			event.preventDefault();
			if (commandK) {
				setCommanding(true);
				return;
			}
			const input = document.getElementById(SEARCH_INPUT_ID);
			if (input) {
				input.focus();
			} else {
				void navigate({ to: "/search" });
			}
		};
		document.addEventListener("keydown", onKeyDown);
		return () => {
			document.removeEventListener("keydown", onKeyDown);
		};
	});

	const railLink = (item: NavigationItem) => {
		const Icon = item.icon;
		return (
			<Link
				aria-current={isCurrent(item.to) ? "page" : undefined}
				class="rail-link"
				to={item.to}
			>
				<Icon aria-hidden="true" class="size-[1.125rem] flex-none" />
				<span class="flex-1 truncate">{t(item.label)}</span>
				<Show when={item.to === "/search"}>
					<kbd>/</kbd>
				</Show>
			</Link>
		);
	};

	const moreLink = (item: NavigationItem) => {
		const Icon = item.icon;
		return (
			<Link
				aria-current={isCurrent(item.to) ? "page" : undefined}
				class="row gap-3 px-2 py-1 aria-[current=page]:font-semibold"
				onClick={() => moreMenu?.hidePopover?.()}
				to={item.to}
			>
				<IconTile>
					<Icon />
				</IconTile>
				{t(item.label)}
			</Link>
		);
	};

	const openCurrentRouteInFullPage = () => {
		const openInFullPage = hostConfig.openInFullPage;
		if (!openInFullPage) {
			return;
		}
		const current = location();
		const targetPath = `${current.pathname}${current.searchStr ?? ""}`;
		void openInFullPage(targetPath);
	};

	const serverStatus = () => (
		<StatusText
			label={t(connectionStatusLabel(connectionSnapshot().connectionStatus))}
			title={connectionSnapshot().connectionMessage ?? undefined}
			tone={connectionStatusTone(connectionSnapshot().connectionStatus)}
		/>
	);

	return (
		<div class="app-shell" ref={shell}>
			<a
				class="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-2 focus:bg-surface-raised focus:shadow-popover focus:px-3 focus:py-2"
				href="#main"
			>
				{t("shell.skipToContent")}
			</a>
			<div class="app-frame">
				<aside class="app-rail">
					<div class="flex items-center justify-between gap-2 px-3 pb-5">
						<Brand />
						<Show when={hostConfig.openInFullPage}>
							<button
								aria-label={t("shell.openInFullTab")}
								class="btn btn-ghost btn-square btn-xs"
								onClick={openCurrentRouteInFullPage}
								title={t("shell.openInFullTab")}
								type="button"
							>
								<ExternalLink aria-hidden="true" class="size-3.5" />
							</button>
						</Show>
					</div>
					<button
						class="rail-command"
						onClick={() => setCommanding(true)}
						title={t("palette.open")}
						type="button"
					>
						<Command aria-hidden="true" class="size-4 flex-none" />
						<span class="flex-1 truncate text-left">
							{t("palette.trigger")}
						</span>
						<kbd>{hostConfig.presentation.commandShortcut}</kbd>
					</button>
					<nav
						aria-label={t("shell.main")}
						class="flex min-h-0 flex-1 flex-col overflow-y-auto"
					>
						<ul>
							<For each={leadItems()}>
								{(item) => (
									<li data-starts-run={item.startsRun ? "" : undefined}>
										{railLink(item)}
									</li>
								)}
							</For>
						</ul>
						<ul class="mt-auto pt-4">
							<For each={clientItems()}>
								{(item) => <li>{railLink(item)}</li>}
							</For>
						</ul>
					</nav>
					<dl class="rail-foot mt-2 space-y-1.5">
						<dt class="sr-only">{t("common.server")}</dt>
						<dd class="flex flex-col">
							{serverStatus()}
							<span class="muted truncate pl-4 font-mono text-[0.6875rem]">
								{serverLabel()}
							</span>
						</dd>
						<dt class="sr-only">{t("shell.session")}</dt>
						<dd>
							<StatusText
								class="max-w-full"
								label={activeSessionDisplayName() ?? t("shell.notSignedIn")}
								tone={
									activeSessionDisplayName() ? StatusTone.Ok : StatusTone.Idle
								}
							/>
						</dd>
					</dl>
				</aside>
				<header class="app-strip">
					<div class="min-w-0 flex-1">
						<Brand />
					</div>
					<div class="text-xs">{serverStatus()}</div>
					<button
						aria-label={t("palette.open")}
						class="strip-action"
						onClick={() => setCommanding(true)}
						title={t("palette.open")}
						type="button"
					>
						<Command aria-hidden="true" class="size-[1.125rem]" />
					</button>
					<For each={stripItems()}>
						{(item) => {
							const Icon = item.icon;
							return (
								<Link
									aria-current={isCurrent(item.to) ? "page" : undefined}
									aria-label={t(item.label)}
									class="strip-action"
									title={t(item.label)}
									to={item.to}
								>
									<Icon aria-hidden="true" class="size-[1.125rem]" />
								</Link>
							);
						}}
					</For>
					<Show when={hostConfig.openInFullPage}>
						<button
							aria-label={t("shell.openInFullTab")}
							class="strip-action"
							onClick={openCurrentRouteInFullPage}
							title={t("shell.openInFullTab")}
							type="button"
						>
							<ExternalLink aria-hidden="true" class="size-[1.125rem]" />
						</button>
					</Show>
				</header>
				<main class="app-main" id="main" tabindex={-1}>
					{props.children}
				</main>
				<nav aria-label={t("shell.mainCompact")} class="app-tabs">
					<For each={tabItems()}>
						{(item) => {
							const Icon = item.icon;
							return (
								<Link
									aria-current={isCurrent(item.to) ? "page" : undefined}
									aria-label={t(item.label)}
									class="app-tab"
									to={item.to}
								>
									<Icon aria-hidden="true" class="size-[1.125rem]" />
									<span class="max-w-full truncate px-1">
										{t(item.tabLabel ?? item.label)}
									</span>
								</Link>
							);
						}}
					</For>
					<Show when={moreItems().length > 0}>
						<button
							aria-current={
								moreItems().some((item) => isCurrent(item.to))
									? "page"
									: undefined
							}
							class="app-tab"
							popovertarget="more-menu"
							type="button"
						>
							<Ellipsis aria-hidden="true" class="size-[1.125rem]" />
							{t("shell.more")}
						</button>
					</Show>
				</nav>
				<div
					class="more-menu"
					id="more-menu"
					popover="auto"
					ref={(element) => {
						moreMenu = element;
					}}
				>
					<ul>
						<For each={moreItems()}>
							{(item) => (
								<li data-starts-run={item.startsRun ? "" : undefined}>
									{moreLink(item)}
								</li>
							)}
						</For>
					</ul>
				</div>
			</div>
			<Show when={commanding()}>
				<Loading fallback={null}>
					<CommandPalette onClose={() => setCommanding(false)} />
				</Loading>
			</Show>
		</div>
	);
}
