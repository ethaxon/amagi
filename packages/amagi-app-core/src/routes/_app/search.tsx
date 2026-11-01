import LockKeyhole from "@lucide/solid/icons/lock-keyhole";
import Search from "@lucide/solid/icons/search";
import SearchX from "@lucide/solid/icons/search-x";
import {
	keepPreviousData,
	useInfiniteQuery,
	useQuery,
} from "@tanstack/solid-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/solid-router";
import { type } from "arktype";
import { isEqual } from "es-toolkit/predicate";
import {
	createEffect,
	createMemo,
	createSignal,
	For,
	latest,
	Match,
	onSettled,
	Show,
	Switch,
} from "solid-js";
import type {
	AppCoreSearchBookmarksOptions,
	AppCoreSearchResultItemView,
} from "../../api-client";
import {
	apiLibrariesQueryKey,
	apiSearchQueryKey,
	isVaultUnlockRequired,
} from "../../api-client";
import { useVaultLibraries } from "../../api-client/vault-queries";
import { useAppServices } from "../../app";
import { SEARCH_INPUT_ID } from "../../components/layout/search-input-id";
import { EmptyState } from "../../components/ui/empty-state";
import { Notice, NoticeTone } from "../../components/ui/notice";
import { Page } from "../../components/ui/page";
import { StarToggle } from "../../components/ui/star-toggle";
import { normalizeTags, TagInput } from "../../components/ui/tag-input";
import { useI18n } from "../../i18n";
import { NodeTile } from "./libraries/-node-glyph";
import { StarMark, TagLine } from "./libraries/-node-meta";
import { displayTitle } from "./libraries/-tree-model";

const PAGE_SIZE = 50;
const TYPING_PAUSE_MS = 250;

// The router reads `?q=2026` as a number and `?starred=true` as a boolean.
const searchParam = type("string | number | boolean | undefined").pipe(
	(value) => (value === undefined ? undefined : String(value)),
);

const searchFlag = type("string | number | boolean | undefined").pipe(
	(value) => (String(value) === "true" ? true : undefined),
);

const searchRouteSchema = type({
	"q?": searchParam,
	"libraryId?": searchParam,
	"tags?": searchParam,
	"starred?": searchFlag,
	"includeVault?": searchFlag,
});

export const Route = createFileRoute("/_app/search")({
	// A vault search names what is in the vault.
	staticData: {
		resume: true,
		privateView: (search) => search.includeVault === true,
	},
	validateSearch: searchRouteSchema.onUndeclaredKey("delete"),
	component: SearchRoute,
});

function SearchRoute() {
	const { t } = useI18n();
	const navigate = useNavigate({ from: "/search" });
	const {
		apiClient: client,
		apiBaseUrl,
		selectedAuthSource,
	} = useAppServices();
	const search = Route.useSearch();

	const connectionOptions = createMemo(() => ({
		apiBaseUrl: apiBaseUrl(),
		selectedAuthSource: selectedAuthSource(),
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
	const libraries = createMemo(() =>
		librariesQuery.isSuccess
			? (librariesQuery.data ?? []).filter(
					(library) => library.kind === "normal",
				)
			: [],
	);
	const libraryId = () => search().libraryId;
	const tags = createMemo(() => parseTags(search().tags));
	const starred = createMemo(() => search().starred === true);
	const includeVault = createMemo(() => search().includeVault === true);
	// Publish the URL immediately. Only the remote request waits for typing to pause.
	const [term, setTerm] = createSignal("");
	createEffect(
		() => search().q ?? "",
		(q) => {
			const timer = setTimeout(() => setTerm(q.trim()), TYPING_PAUSE_MS);
			return () => clearTimeout(timer);
		},
	);
	const filter = createMemo(
		(): AppCoreSearchBookmarksOptions => ({
			...(term() ? { q: term() } : {}),
			...(libraryId() ? { libraryId: libraryId() } : {}),
			...(tags().length > 0 ? { tags: tags() } : {}),
			...(starred() ? { starred: true } : {}),
			...(includeVault() ? { includeVault: true } : {}),
		}),
		{ equals: isEqual },
	);
	const searching = createMemo(() => {
		const { q, tags, starred } = filter();
		return Boolean(q || tags || starred);
	});

	const changeText = (q: string) =>
		void navigate({
			replace: true,
			search: (current) => ({ ...current, q: q || undefined }),
		});
	let searchInput: HTMLInputElement | undefined;
	onSettled(() => {
		searchInput?.focus();
	});

	return (
		<Page layout="fill" title={t("common.search")}>
			<div class="flex h-full flex-col">
				{/* Where, then what, then switches. Filters answer a change at once; `latest` keeps them ahead of the results. */}
				<search class="grid flex-none grid-flow-dense grid-cols-[minmax(0,1fr)_auto] gap-2 page-gutter pb-4 @min-[40rem]/page:grid-cols-[14rem_minmax(0,1fr)_auto] @min-[40rem]/page:pb-5 @min-[60rem]/page:grid-cols-[14rem_minmax(0,1fr)_auto_auto]">
					<label class="input input-lg col-span-full w-full">
						<Search aria-hidden="true" class="size-4 flex-none opacity-60" />
						<span class="sr-only">{t("search.searchBookmarksAndFolders")}</span>
						<input
							autocomplete="off"
							id={SEARCH_INPUT_ID}
							ref={searchInput}
							onInput={(event) => changeText(event.currentTarget.value)}
							placeholder={t("search.titleAddressFolderTagOr")}
							spellcheck="false"
							type="search"
							value={search().q ?? ""}
						/>
					</label>
					<label class="sr-only" for="search-library">
						{t("common.library")}
					</label>
					<select
						class="select w-full"
						id="search-library"
						onChange={(event) => {
							const next = event.currentTarget.value;
							void navigate({
								replace: true,
								search: (current) => ({
									...current,
									libraryId: next || undefined,
								}),
							});
						}}
						value={latest(libraryId) ?? ""}
					>
						<option value="">{t("common.allLibraries")}</option>
						<For each={libraries()} keyed={(library) => library.id}>
							{(library) => (
								<option value={library().id}>{library().name}</option>
							)}
						</For>
					</select>
					<label class="sr-only" for="search-tags">
						{t("common.tags")}
					</label>
					<TagInput
						class="col-span-2 @min-[40rem]/page:col-span-1"
						id="search-tags"
						onChange={(update) =>
							void navigate({
								replace: true,
								search: (current) => ({
									...current,
									tags: update(parseTags(current.tags)).join(",") || undefined,
								}),
							})
						}
						placeholder={t("search.filterByTag")}
						tags={latest(tags)}
					/>
					<StarToggle
						label={t("common.starred")}
						onChange={(next) =>
							void navigate({
								replace: true,
								search: (current) => ({
									...current,
									starred: next || undefined,
								}),
							})
						}
						pressed={latest(starred)}
						size="md"
					/>
					<label class="col-span-full flex w-fit items-center gap-2 text-[0.8125rem] @min-[60rem]/page:col-span-1 @min-[60rem]/page:pl-3">
						<input
							checked={latest(includeVault)}
							class="toggle toggle-sm"
							onChange={(event) => {
								const next = event.currentTarget.checked;
								void navigate({
									replace: true,
									search: (current) => ({
										...current,
										includeVault: next || undefined,
									}),
								});
							}}
							type="checkbox"
						/>
						{t("search.includeUnlockedVault")}
					</label>
				</search>
				<div class="workspace-sheet flex-1 overflow-y-auto">
					<Show
						fallback={
							<EmptyState icon={<Search />} title={t("search.findABookmark")}>
								{latest(includeVault)
									? t("search.hintWithUnlockedVaults")
									: t("search.hintWithoutVaults")}
							</EmptyState>
						}
						when={searching()}
					>
						<SearchResults
							filter={filter()}
							onLeaveVaultOut={() =>
								void navigate({
									replace: true,
									search: (current) => ({
										...current,
										includeVault: undefined,
									}),
								})
							}
						/>
					</Show>
				</div>
			</div>
		</Page>
	);
}

/**
 * Mounted only with something to search for: a disabled query never resolves,
 * and its pending read would hold every update committed alongside it.
 */
function SearchResults(props: {
	filter: AppCoreSearchBookmarksOptions;

	onLeaveVaultOut: () => void;
}) {
	const { t } = useI18n();
	const {
		apiClient: client,
		apiBaseUrl,
		selectedAuthSource,
	} = useAppServices();

	const { grants, query: vaults } = useVaultLibraries(
		() => !!props.filter.includeVault,
	);
	const resultsQuery = useInfiniteQuery(() => {
		const activeClient = client();
		const filter = props.filter;
		const connection = {
			apiBaseUrl: apiBaseUrl(),
			selectedAuthSource: selectedAuthSource(),
		};
		return {
			queryKey: filter.includeVault
				? [
						...apiSearchQueryKey(connection),
						grants().map((g) => g.vault.unlockSessionId),
						filter,
					]
				: apiSearchQueryKey(connection, filter),
			queryFn: async ({ pageParam }: { pageParam: string | null }) => {
				if (!activeClient) {
					throw new Error("API client is unavailable");
				}
				return activeClient.searchBookmarks({
					...filter,
					limit: PAGE_SIZE,
					...(pageParam ? { cursor: pageParam } : {}),
				});
			},
			initialPageParam: null as string | null,
			getNextPageParam: (page: { nextCursor: string | null }) =>
				page.nextCursor,
			enabled:
				activeClient !== null && (!filter.includeVault || vaults.isSuccess),
			// Keep previous normal results visible while filters change, but never retain
			// vault results once the user searches without vault items.
			placeholderData: (previousData, previousQuery) => {
				const previousFilter = previousQuery?.queryKey.at(-1) as
					| AppCoreSearchBookmarksOptions
					| undefined;
				return previousFilter?.includeVault
					? undefined
					: keepPreviousData(previousData);
			},
			// Vault results go once they are off screen, and a locked vault is an answer.
			...(filter.includeVault
				? {
						gcTime: 0,
						retry: (failures: number, error: Error) =>
							failures < 3 && !isVaultUnlockRequired(error),
					}
				: {}),
		};
	});
	// Earlier pages stay when a later one fails, and previous results stay while filters change.
	const pages = createMemo(() =>
		resultsQuery.dataUpdatedAt > 0 || resultsQuery.isPlaceholderData
			? (resultsQuery.data?.pages ?? [])
			: [],
	);
	// An offset cursor can repeat an item when the library changed between pages.
	const items = createMemo(() => [
		...new Map(
			pages().flatMap((page) =>
				page.items
					.filter(
						(item) =>
							item.libraryKind === "normal" ||
							(props.filter.includeVault &&
								grants().some((g) => g.vault.id === item.node.libraryId)),
					)
					.map((item) => [item.node.id, item] as const),
			),
		).values(),
	]);
	const totalCount = createMemo(() => pages().at(-1)?.totalCount ?? 0);

	return (
		<Switch>
			{/* Also when a vault locks between pages: what it held goes with it. */}
			<Match when={props.filter.includeVault && vaults.error}>
				<p role="alert">{vaults.error?.message}</p>
			</Match>
			<Match when={isVaultUnlockRequired(resultsQuery.error)}>
				<div class="p-4">
					<Notice
						actions={
							<button
								class="btn btn-sm"
								onClick={() => props.onLeaveVaultOut()}
								type="button"
							>
								{t("search.searchWithoutIt")}
							</button>
						}
						title={t("search.yourVaultIsLocked")}
						tone={NoticeTone.Info}
					>
						<Link class="text-link" to="/vault">
							{t("search.unlockItInVault")}
						</Link>{" "}
						{t("search.searchThenComeBack")}
					</Notice>
				</div>
			</Match>
			<Match when={pages().length === 0 && resultsQuery.error}>
				{(error) => (
					<div class="p-4">
						<Notice
							actions={
								<button
									class="btn btn-sm"
									onClick={() => void resultsQuery.refetch()}
									type="button"
								>
									{t("common.retry")}
								</button>
							}
							title={t("search.searchCouldNotRun")}
							tone={NoticeTone.Error}
						>
							{error().message}
						</Notice>
					</div>
				)}
			</Match>
			<Match when={pages().length === 0}>
				<p class="muted p-4" role="status">
					{t("search.searching")}
				</p>
			</Match>
			<Match when={items().length === 0}>
				<EmptyState icon={<SearchX />} title={t("search.noMatches")}>
					{t("search.tryFewerWordsOrTags")}
				</EmptyState>
			</Match>
			<Match when={items().length > 0}>
				<p
					aria-live="polite"
					class="muted px-4 pt-3 text-[0.8125rem] tabular-nums"
				>
					{t("search.countMatch", { count: totalCount() })}
					<Show when={items().length < totalCount()}>
						{t("search.firstCountShown", { count: items().length })}
					</Show>
				</p>
				<ul aria-label={t("search.searchResults")} class="p-2">
					<For each={items()} keyed={(item) => item.node.id}>
						{(item) => (
							<ResultEntry
								inVault={item().libraryKind === "vault"}
								item={item()}
							/>
						)}
					</For>
				</ul>
				<Show when={resultsQuery.hasNextPage}>
					<div class="space-y-3 px-4 pb-4">
						<Show when={resultsQuery.isFetchNextPageError}>
							<Notice
								title={t("search.moreResultsCouldNotLoaded")}
								tone={NoticeTone.Error}
							>
								{resultsQuery.error?.message}
							</Notice>
						</Show>
						<button
							class="btn btn-sm"
							disabled={resultsQuery.isFetchingNextPage}
							onClick={() => void resultsQuery.fetchNextPage()}
							type="button"
						>
							{resultsQuery.isFetchingNextPage
								? t("common.loading")
								: resultsQuery.isFetchNextPageError
									? t("common.retry")
									: t("search.loadMore")}
						</button>
					</div>
				</Show>
			</Match>
		</Switch>
	);
}

function parseTags(value: string | number | boolean | undefined): string[] {
	return normalizeTags(String(value ?? "").split(","));
}

function ResultEntry(props: {
	item: AppCoreSearchResultItemView;
	inVault: boolean;
}) {
	const { t } = useI18n();
	const node = createMemo(() => props.item.node);

	return (
		<li>
			<Link
				class="row row-roomy items-start gap-3 px-2"
				params={{
					...(props.inVault
						? { vaultLibraryId: node().libraryId }
						: { libraryId: node().libraryId }),
					folderId:
						node().nodeType === "folder"
							? node().id
							: (node().parentId ?? undefined),
				}}
				search={{ nodeId: node().id }}
				to={
					props.inVault
						? "/vault/libraries/$vaultLibraryId/{-$folderId}"
						: "/libraries/$libraryId/{-$folderId}"
				}
			>
				<NodeTile
					faviconAssetId={props.inVault ? null : node().meta?.faviconAssetId}
					size="md"
					type={node().nodeType}
					url={node().url}
				/>
				<span class="result-line">
					<span class="min-w-0">
						<span class="entry-name">
							<span class="min-w-0 truncate font-medium">
								{displayTitle(node(), t)}
							</span>
							<StarMark node={node()} />
							<Show when={props.inVault}>
								<span
									class="flex-none text-secondary"
									title={t("search.inAVault")}
								>
									<LockKeyhole aria-hidden="true" class="size-3.5" />
									<span class="sr-only">{t("search.inAVault")}</span>
								</span>
							</Show>
						</span>
						<Show when={node().meta?.description}>
							{(description) => (
								<span class="mt-0.5 block truncate text-[0.8125rem]">
									{description()}
								</span>
							)}
						</Show>
						<Show when={node().url}>
							{(url) => (
								<span class="muted mt-0.5 block truncate font-mono text-xs">
									{url()}
								</span>
							)}
						</Show>
					</span>
					{/* Where it is filed: below what it is, or beside it when wide. */}
					<span class="result-place">
						<span class="truncate">{props.item.path.join(" / ")}</span>
						<TagLine node={node()} />
					</span>
				</span>
			</Link>
		</li>
	);
}
