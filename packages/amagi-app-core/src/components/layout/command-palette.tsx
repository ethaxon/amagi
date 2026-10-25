import Bookmark from "@lucide/solid/icons/bookmark";
import Folder from "@lucide/solid/icons/folder";
import Languages from "@lucide/solid/icons/languages";
import LibraryBig from "@lucide/solid/icons/library-big";
import LockKeyhole from "@lucide/solid/icons/lock-keyhole";
import Rows3 from "@lucide/solid/icons/rows-3";
import Search from "@lucide/solid/icons/search";
import SunMoon from "@lucide/solid/icons/sun-moon";
import { useQuery, useQueryClient } from "@tanstack/solid-query";
import { useNavigate } from "@tanstack/solid-router";
import {
	createEffect,
	createMemo,
	createSignal,
	createUniqueId,
	For,
	onSettled,
	Show,
} from "solid-js";
import { toast } from "solid-sonner";
import type { AppCoreVaultLibrarySummaryView } from "../../api-client";
import {
	apiAuditEventsQueryKey,
	apiLibrariesQueryKey,
	apiLibraryTreeQueryKey,
	apiSearchQueryKey,
	apiVaultLibrariesQueryKey,
} from "../../api-client";
import { useAppServices } from "../../app";
import { ClientDensity, ClientTheme } from "../../appearance";

import {
	paletteKeywordVariants,
	type SimpleMessageKey,
	useI18n,
} from "../../i18n";
import { clientLocales } from "../../i18n/locale";
import { languageCommandKeys } from "../../i18n/palette-keywords";
import type { ClientPreferences } from "../../settings";
import { IconTile, IconTileTone } from "../ui/icon-tile";
import { type NavigationIcon, visibleNavigation } from "./navigation";

const SEARCH_LENGTH = 2;
const SEARCH_LIMIT = 8;
const TYPING_PAUSE_MS = 200;

interface PaletteItem {
	id: string;
	label: string;
	/** Says where it is or what is set, and is searched too. */
	detail?: string;
	tags?: readonly string[];
	mono?: boolean;
	current?: boolean;
	/** Other words that find it, such as its name in the other language. */
	keywords?: readonly string[];
	icon: NavigationIcon;
	tone?: IconTileTone;
	run: () => void;
}

interface PaletteGroup {
	id: string;
	label: string;
	items: PaletteItem[];
}

const preferenceCommands: ReadonlyArray<{
	key: SimpleMessageKey;
	icon: NavigationIcon;
	patch: Partial<ClientPreferences>;
}> = [
	{
		key: "palette.themeSystem",
		icon: SunMoon,
		patch: { theme: ClientTheme.System },
	},
	{
		key: "palette.themeLight",
		icon: SunMoon,
		patch: { theme: ClientTheme.Light },
	},
	{
		key: "palette.themeDark",
		icon: SunMoon,
		patch: { theme: ClientTheme.Dark },
	},
	...clientLocales.map((locale) => ({
		key: languageCommandKeys[locale],
		icon: Languages,
		patch: { locale },
	})),
	{
		key: "palette.densityComfortable",
		icon: Rows3,
		patch: { density: ClientDensity.Comfortable },
	},
	{
		key: "palette.densityCompact",
		icon: Rows3,
		patch: { density: ClientDensity.Compact },
	},
];

/** Mounted only while it is open, so nothing is read or asked for otherwise. */
export function CommandPalette(props: { onClose: () => void }) {
	const { t } = useI18n();
	const listId = createUniqueId();
	const navigate = useNavigate();
	const queryClient = useQueryClient();

	const {
		isAuthenticated: authenticated,
		currentSettings: settings,
		settings: settingsService,
		apiClient: client,
	} = useAppServices();
	const [text, setText] = createSignal("");
	const [searchText, setSearchText] = createSignal("");
	const [chosenId, setChosenId] = createSignal<string | null>(null);
	let dialog: HTMLDialogElement | undefined;
	let input: HTMLInputElement | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;

	const connectionOptions = createMemo(() => ({
		apiBaseUrl: settings().apiBaseUrl,
		selectedAuthSource: settings().selectedAuthSource,
	}));
	const librariesQuery = useQuery(() => {
		const activeClient = client();
		return {
			queryKey: apiLibrariesQueryKey(connectionOptions()),
			queryFn: async () => {
				if (!activeClient) {
					throw new Error("API client is unavailable");
				}
				return activeClient.listLibraries();
			},
			enabled: activeClient !== null,
		};
	});
	// Names and lock states only; nothing here opens a vault.
	const vaultsQuery = useQuery(() => {
		const activeClient = client();
		return {
			queryKey: apiVaultLibrariesQueryKey(connectionOptions()),
			queryFn: async () => {
				if (!activeClient) {
					throw new Error("API client is unavailable");
				}
				return activeClient.listVaultLibraries();
			},
			enabled: activeClient !== null,
			staleTime: 0,
		};
	});
	const searchQuery = useQuery(() => {
		const activeClient = client();
		// Without `includeVault`, the server leaves every vault out.
		const filter = { q: searchText(), limit: SEARCH_LIMIT };
		return {
			queryKey: apiSearchQueryKey(connectionOptions(), filter),
			queryFn: async () => {
				if (!activeClient) {
					throw new Error("API client is unavailable");
				}
				return activeClient.searchBookmarks(filter);
			},
			enabled: activeClient !== null && filter.q.length >= SEARCH_LENGTH,
		};
	});

	const unlockedVaultIds = createMemo(() =>
		vaultsQuery.isSuccess
			? (vaultsQuery.data ?? [])
					.filter(
						(vault) =>
							vault.unlocked &&
							(!vault.expiresAt ||
								Temporal.Instant.from(vault.expiresAt).epochMilliseconds >
									Temporal.Now.instant().epochMilliseconds),
					)
					.map((vault) => vault.id)
			: [],
	);
	const query = createMemo(() => text().trim());
	/** What is typed is ahead of what has been asked for. */
	const searchSettled = createMemo(() => searchText() === query());

	const lockVaults = async (libraryIds: readonly string[]) => {
		// The palette is gone before the server answers, so nothing is read later.
		const activeClient = client();
		const connection = connectionOptions();
		if (!activeClient) {
			return;
		}
		const results = await Promise.allSettled(
			libraryIds.map((libraryId) => activeClient.lockVaultLibrary(libraryId)),
		);
		const locked = results.flatMap((result) =>
			result.status === "fulfilled" ? [result.value.libraryId] : [],
		);
		const vaultsKey = apiVaultLibrariesQueryKey(connection);
		// A list on its way could still call them unlocked.
		await queryClient.cancelQueries({ queryKey: vaultsKey });
		queryClient.setQueryData<AppCoreVaultLibrarySummaryView[]>(
			vaultsKey,
			(current) =>
				current?.map((vault) =>
					locked.includes(vault.id)
						? {
								...vault,
								unlocked: false,
								unlockSessionId: null,
								expiresAt: null,
								authMethod: null,
							}
						: vault,
				),
		);
		for (const libraryId of locked) {
			const queryKey = apiLibraryTreeQueryKey(connection, libraryId);
			await queryClient.cancelQueries({ queryKey });
			queryClient.removeQueries({ queryKey });
		}
		for (const queryKey of [
			vaultsKey,
			// Results on screen may come from a vault that is closed now.
			apiSearchQueryKey(connection),
			apiAuditEventsQueryKey(connection),
		]) {
			void queryClient.invalidateQueries({ queryKey });
		}
		if (locked.length > 0) {
			toast.success(t("palette.vaultsLocked", { count: locked.length }));
		}
		const failure = results.find((result) => result.status === "rejected");
		if (failure) {
			toast.error(t("palette.vaultsNotLocked"), {
				description:
					failure.reason instanceof Error
						? failure.reason.message
						: String(failure.reason),
			});
		}
	};

	const commandGroups = createMemo((): PaletteGroup[] => {
		const inEveryLanguage = (key: SimpleMessageKey) =>
			paletteKeywordVariants(key);
		const current = settings();
		const unlocked = unlockedVaultIds();
		return [
			{
				id: "navigation",
				label: t("palette.navigation"),
				items: visibleNavigation(authenticated()).map((item) => ({
					id: `navigate:${item.to}`,
					label: t(item.label),
					keywords: inEveryLanguage(item.label),
					icon: item.icon,
					run: () => void navigate({ to: item.to }),
				})),
			},
			{
				id: "libraries",
				label: t("palette.libraries"),
				items: (librariesQuery.isSuccess ? (librariesQuery.data ?? []) : [])
					.filter((library) => library.kind === "normal")
					.map(({ id, name }) => ({
						id: `library:${id}`,
						label: name,
						icon: LibraryBig,
						run: () =>
							void navigate({ to: "/libraries", search: { libraryId: id } }),
					})),
			},
			{
				id: "actions",
				label: t("palette.actions"),
				items: [
					...(unlocked.length > 0
						? [
								{
									id: "lock-vaults",
									label: t("palette.lockVaults"),
									keywords: inEveryLanguage("palette.lockVaults"),
									icon: LockKeyhole,
									tone: IconTileTone.Seafoam,
									run: () => void lockVaults(unlocked),
								},
							]
						: []),
					...preferenceCommands.map(({ key, icon, patch }) => ({
						id: key,
						label: t(key),
						keywords: inEveryLanguage(key),
						icon,
						current: Object.entries(patch).every(
							([name, value]) =>
								current[name as keyof ClientPreferences] === value,
						),
						run: () =>
							void settingsService.updateSettings((saved) => ({
								...saved,
								...patch,
							})),
					})),
				],
			},
		];
	});
	const bookmarkItems = createMemo((): PaletteItem[] => {
		if (!searchSettled() || query().length < SEARCH_LENGTH) {
			return [];
		}
		return (searchQuery.isSuccess ? (searchQuery.data?.items ?? []) : []).map(
			({ node, path }) => {
				const { id, libraryId, parentId, nodeType } = node;
				return {
					id: `bookmark:${id}`,
					label: node.title || node.url || t("common.untitled"),
					detail: node.url
						? node.url.replace(/^https?:\/\/(?:www\.)?/i, "")
						: path.join(" / "),
					tags: [...(node.meta?.tags ?? [])],
					mono: node.url !== null,
					icon: nodeType === "folder" ? Folder : Bookmark,
					tone:
						nodeType === "folder" ? IconTileTone.Brass : IconTileTone.Neutral,
					run: () =>
						void navigate({
							to: "/libraries",
							search: {
								libraryId,
								folderId: nodeType === "folder" ? id : (parentId ?? undefined),
								nodeId: id,
							},
						}),
				};
			},
		);
	});
	const groups = createMemo((): PaletteGroup[] => {
		const words = query().toLowerCase().split(/\s+/).filter(Boolean);
		const q = query();
		return [
			...commandGroups().map((group) => ({
				...group,
				items: group.items.filter((item) => {
					const haystack = [item.label, ...(item.keywords ?? [])]
						.join("\n")
						.toLowerCase();
					return words.every((word) => haystack.includes(word));
				}),
			})),
			{
				id: "bookmarks",
				label: t("palette.bookmarks"),
				items:
					authenticated() && q
						? [
								...bookmarkItems(),
								{
									id: "search-all",
									label: t("palette.searchAll", { query: q }),
									icon: Search,
									run: () => void navigate({ to: "/search", search: { q } }),
								},
							]
						: [],
			},
		].filter((group) => group.items.length > 0);
	});
	const items = createMemo(() => groups().flatMap((group) => group.items));
	const activeId = createMemo(() => {
		const wanted = chosenId();
		const list = items();
		return list.some((item) => item.id === wanted)
			? wanted
			: (list[0]?.id ?? null);
	});
	const optionId = (id: string) => `${listId}-${id}`;

	const changeText = (value: string) => {
		setText(value);
		// What was chosen before belongs to another list.
		setChosenId(null);
		clearTimeout(timer);
		const next = value.trim();
		timer = setTimeout(
			() => setSearchText(next),
			next.length >= SEARCH_LENGTH ? TYPING_PAUSE_MS : 0,
		);
	};
	const move = (step: 1 | -1) => {
		const list = items();
		const index = list.findIndex((item) => item.id === activeId());
		const next = list[(index + step + list.length) % list.length];
		if (next) {
			setChosenId(next.id);
		}
	};
	const runItem = (item: PaletteItem | undefined) => {
		if (item) {
			props.onClose();
			item.run();
		}
	};

	createEffect(activeId, (id) => {
		if (id) {
			dialog?.ownerDocument.getElementById(optionId(id))?.scrollIntoView?.({
				block: "nearest",
			});
		}
	});

	onSettled(() => {
		dialog?.showModal();
		input?.focus();
		return () => {
			clearTimeout(timer);
			// Gives focus back to where it was; its event comes too late to matter.
			dialog?.close();
		};
	});

	return (
		<dialog
			aria-label={t("palette.title")}
			class="modal palette"
			onCancel={(event) => {
				event.preventDefault();
				props.onClose();
			}}
			ref={(element) => {
				dialog = element;
			}}
		>
			<div class="modal-box palette-box">
				<label class="palette-query">
					<Search aria-hidden="true" class="muted size-4 flex-none" />
					<span class="sr-only">{t("palette.placeholder")}</span>
					<input
						aria-activedescendant={
							activeId() ? optionId(activeId() ?? "") : undefined
						}
						aria-autocomplete="list"
						aria-controls={listId}
						aria-expanded="true"
						autocapitalize="off"
						autocomplete="off"
						class="min-w-0 flex-1 outline-none"
						onInput={(event) => changeText(event.currentTarget.value)}
						onKeyDown={(event) => {
							if (event.isComposing) {
								return;
							}
							switch (event.key) {
								case "ArrowDown":
									move(1);
									break;
								case "ArrowUp":
									move(-1);
									break;
								case "Enter":
									runItem(items().find((item) => item.id === activeId()));
									break;
								case "Escape":
									props.onClose();
									break;
								default:
									return;
							}
							event.preventDefault();
						}}
						placeholder={t("palette.placeholder")}
						ref={(element) => {
							input = element;
						}}
						role="combobox"
						spellcheck="false"
						type="text"
						value={text()}
					/>
				</label>
				<div
					aria-label={t("palette.results")}
					class="palette-list"
					id={listId}
					role="listbox"
					tabindex={-1}
				>
					<For
						each={groups()}
						fallback={<p class="muted px-3 py-2">{t("palette.empty")}</p>}
						keyed={(group) => group.id}
					>
						{(group) => (
							// biome-ignore lint/a11y/useSemanticElements: a fieldset cannot hold options
							<div
								aria-labelledby={`${listId}-${group().id}`}
								class="pb-1.5"
								role="group"
							>
								<p
									class="muted px-3 pt-1.5 pb-1 text-xs"
									id={`${listId}-${group().id}`}
								>
									{group().label}
								</p>
								<For each={group().items} keyed={(item) => item.id}>
									{(item) => {
										const active = createMemo(() => item().id === activeId());
										return (
											// biome-ignore lint/a11y/useKeyWithClickEvents: keys stay with the text box
											// biome-ignore lint/a11y/useFocusableInteractive: focus stays in the text box
											<div
												aria-selected={active() ? "true" : "false"}
												class="row cursor-pointer gap-3 px-3"
												data-selected={active() ? "true" : undefined}
												id={optionId(item().id)}
												onClick={() => runItem(item())}
												onPointerMove={() => setChosenId(item().id)}
												role="option"
											>
												<PaletteIcon icon={item().icon} tone={item().tone} />
												<span class="min-w-0 flex-auto truncate">
													{item().label}
												</span>
												<Show when={item().tags?.length}>
													<span class="muted max-w-[30%] flex-none truncate text-xs">
														{item().tags?.join(", ")}
													</span>
												</Show>
												<Show when={item().detail}>
													<span
														class={[
															"muted max-w-[45%] flex-initial truncate text-xs",
															{ "font-mono": !!item().mono },
														]}
													>
														{item().detail}
													</span>
												</Show>
												<Show when={item().current}>
													<span class="flex-none text-secondary text-xs">
														{t("palette.current")}
													</span>
												</Show>
											</div>
										);
									}}
								</For>
							</div>
						)}
					</For>
					<Show when={authenticated() && query().length >= SEARCH_LENGTH}>
						<p
							class={[
								"px-3 pb-2 text-xs empty:hidden",
								searchQuery.isError ? "text-error" : "muted",
							]}
							role="status"
						>
							{!searchSettled() || searchQuery.isLoading
								? t("palette.searching")
								: searchQuery.isError
									? t("palette.searchFailed")
									: ""}
						</p>
					</Show>
				</div>
				<p aria-hidden="true" class="palette-hints">
					<span>
						<kbd>↑</kbd> <kbd>↓</kbd> {t("palette.hintMove")}
					</span>
					<span>
						<kbd>↵</kbd> {t("palette.hintRun")}
					</span>
					<span>
						<kbd>Esc</kbd> {t("palette.hintClose")}
					</span>
				</p>
			</div>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: Escape closes it too */}
			{/* biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes it too */}
			<div class="modal-backdrop" onClick={() => props.onClose()} />
		</dialog>
	);
}

/** A change of icon has to rebuild the SVG, which a changed prop alone does not. */
function PaletteIcon(props: { icon: NavigationIcon; tone?: IconTileTone }) {
	return (
		<IconTile size="sm" tone={props.tone ?? IconTileTone.Neutral}>
			<Show keyed when={props.icon}>
				{(Icon) => <Icon />}
			</Show>
		</IconTile>
	);
}
