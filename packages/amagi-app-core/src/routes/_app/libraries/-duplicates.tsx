import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query";
import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js";
import { toast } from "solid-sonner";
import type {
	AppCoreDuplicateGroupView,
	AppCoreMergeDuplicatesInput,
} from "../../../api-client";
import {
	apiLibraryDuplicatesQueryKey,
	MERGE_DUPLICATES_LIMIT,
} from "../../../api-client";
import { useAppServices } from "../../../app";
import { Notice, NoticeTone } from "../../../components/ui/notice";
import { useI18n } from "../../../i18n";

import { StarMark, TagLine } from "./-node-meta";
import { displayTitle } from "./-tree-model";

/** Contents of the duplicates dialog; mounted only while it is open. */
export function Duplicates(props: {
	libraryId: string;
	/** Re-reads what the rest of the page shows of this library. */
	onMerged: () => Promise<void>;
}) {
	const { t } = useI18n();
	const queryClient = useQueryClient();
	const {
		apiClient: client,
		apiBaseUrl,
		selectedAuthSource,
	} = useAppServices();

	const duplicatesKey = createMemo(() =>
		apiLibraryDuplicatesQueryKey(
			{ apiBaseUrl: apiBaseUrl(), selectedAuthSource: selectedAuthSource() },
			props.libraryId,
		),
	);
	const duplicatesQuery = useQuery(() => {
		const activeClient = client();
		const { libraryId } = props;
		return {
			queryKey: duplicatesKey(),
			queryFn: async () => {
				if (!activeClient) {
					throw new Error("API client is unavailable");
				}
				return activeClient.listLibraryDuplicates(libraryId);
			},
			enabled: activeClient !== null,
			// Merging acts on exactly what is listed, so start from a fresh list.
			gcTime: 0,
			staleTime: 0,
		};
	});
	const found = createMemo(() =>
		duplicatesQuery.isSuccess ? (duplicatesQuery.data ?? null) : null,
	);

	const mergeMutation = useMutation(() => ({
		mutationFn: async (input: AppCoreMergeDuplicatesInput) => {
			const activeClient = client();
			if (!activeClient) {
				throw new Error("API client is unavailable");
			}
			return activeClient.mergeLibraryDuplicates(props.libraryId, input);
		},
		onSuccess: ({ keepNode, removedNodeIds }) => {
			toast.success(
				t("libraries.keptNameRemovedCountCopy", {
					name: displayTitle(keepNode, t),
					count: removedNodeIds.length,
				}),
			);
		},
		// A refusal means the list has changed since it was read.
		onSettled: async () => {
			await Promise.all([
				queryClient.invalidateQueries({ queryKey: duplicatesKey() }),
				props.onMerged(),
			]);
		},
	}));

	return (
		<Switch>
			<Match when={duplicatesQuery.error}>
				{(error) => (
					<Notice
						actions={
							<button
								class="btn btn-sm"
								onClick={() => void duplicatesQuery.refetch()}
								type="button"
							>
								{t("common.retry")}
							</button>
						}
						title={t("libraries.duplicatesCouldNotBeLoaded")}
						tone={NoticeTone.Error}
					>
						{error().message}
					</Notice>
				)}
			</Match>
			<Match when={duplicatesQuery.isLoading}>
				<p class="muted" role="status">
					{t("libraries.lookingForDuplicates")}
				</p>
			</Match>
			<Match when={found()?.groups.length === 0}>
				<p class="muted">{t("libraries.everyAddressLibrarySavedOnly")}</p>
			</Match>
			<Match when={found()}>
				{(duplicates) => (
					<>
						<p class="muted">
							{t("libraries.oneAddressSavedMoreThan", {
								addresses: duplicates().totalGroups,
								bookmarks: duplicates().totalDuplicateNodes,
							})}
						</p>
						<ul class="mt-4">
							<For
								each={duplicates().groups}
								keyed={(group) => group.normalizedUrl}
							>
								{(group) => (
									<li class="border-hairline border-t py-5 last:pb-0">
										<DuplicateGroup
											busy={mergeMutation.isPending}
											group={group()}
											onMerge={async (input) => {
												await mergeMutation.mutate(input);
											}}
										/>
									</li>
								)}
							</For>
						</ul>
					</>
				)}
			</Match>
		</Switch>
	);
}

function DuplicateGroup(props: {
	group: AppCoreDuplicateGroupView;
	busy: boolean;
	/** Rejects with what to show. */
	onMerge: (input: AppCoreMergeDuplicatesInput) => Promise<void>;
}) {
	const { t, formatDateTime } = useI18n();
	const [chosen, setChosen] = createSignal<string | null>(null);
	const [mergeMeta, setMergeMeta] = createSignal(true);
	const [error, setError] = createSignal<string | null>(null);
	const keepNodeId = createMemo(() =>
		props.group.items.some((item) => item.node.id === chosen())
			? (chosen() ?? props.group.suggestedKeepNodeId)
			: props.group.suggestedKeepNodeId,
	);

	const merge = async () => {
		const keep = keepNodeId();
		setError(null);
		try {
			await props.onMerge({
				keepNodeId: keep,
				removeNodeIds: props.group.items
					.map((item) => item.node.id)
					.filter((id) => id !== keep)
					.slice(0, MERGE_DUPLICATES_LIMIT),
				mergeMeta: mergeMeta(),
			});
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		}
	};

	return (
		<fieldset class="min-w-0">
			<legend class="w-full">
				<span class="block break-all font-mono text-[0.8125rem]">
					{props.group.normalizedUrl}
				</span>
				<span class="muted block text-xs">
					{t("libraries.countCopies", { count: props.group.items.length })}
				</span>
			</legend>
			<ul class="mt-2">
				<For each={props.group.items} keyed={(item) => item.node.id}>
					{(item) => (
						<li>
							<label
								class="row cursor-pointer items-start gap-3 px-2 py-1.5"
								data-selected={
									item().node.id === keepNodeId() ? "true" : undefined
								}
							>
								<input
									checked={item().node.id === keepNodeId()}
									class="radio radio-xs mt-1 checked:text-secondary"
									disabled={props.busy}
									name={`keep-${props.group.normalizedUrl}`}
									onChange={() => setChosen(item().node.id)}
									type="radio"
									value={item().node.id}
								/>
								<span class="min-w-0 flex-1">
									<span class="flex min-w-0 items-center gap-2">
										<span class="min-w-0 truncate font-medium">
											{displayTitle(item().node, t)}
										</span>
										<StarMark node={item().node} />
										<Show when={item().node.id === keepNodeId()}>
											<span class="flex-none text-secondary text-xs">
												{t("libraries.keep")}
											</span>
										</Show>
									</span>
									<span class="muted block break-words text-xs">
										{t("libraries.placeAddedTime", {
											place: item().path.join(" / ") || t("libraries.topLevel"),
											time: formatDateTime(item().node.createdAt),
										})}
									</span>
									<TagLine class="block" node={item().node} />
								</span>
							</label>
						</li>
					)}
				</For>
			</ul>
			<Show when={error()}>
				{(message) => (
					<div class="mt-2">
						<Notice
							title={t("libraries.nothingWasMerged")}
							tone={NoticeTone.Error}
						>
							{message()}
						</Notice>
					</div>
				)}
			</Show>
			<div class="mt-2 flex flex-wrap items-center justify-between gap-2 px-2">
				<label
					class="flex min-h-9 items-center gap-2"
					title={t("libraries.alsoCarriesOverStarReading")}
				>
					<input
						checked={mergeMeta()}
						class="checkbox checkbox-xs"
						disabled={props.busy}
						onChange={(event) => setMergeMeta(event.currentTarget.checked)}
						type="checkbox"
					/>
					{t("libraries.mergeTagsNotes")}
				</label>
				<button
					aria-label={t("libraries.mergeGroupAddress", {
						address: props.group.normalizedUrl,
					})}
					class="btn btn-tint btn-sm"
					disabled={props.busy}
					onClick={() => void merge()}
					type="button"
				>
					{t("libraries.mergeGroup")}
				</button>
			</div>
		</fieldset>
	);
}
