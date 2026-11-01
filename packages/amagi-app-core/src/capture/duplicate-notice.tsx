import { useQuery } from "@tanstack/solid-query";
import { Link } from "@tanstack/solid-router";
import { createMemo, For, Match, Show, Switch } from "solid-js";
import { apiNodeLookupQueryKey } from "../api-client";
import { useAppServices } from "../app";
import { Notice, NoticeTone } from "../components/ui/notice";
import { useI18n } from "../i18n";
import { displayTitle } from "../routes/_app/libraries/-tree-model";

const VISIBLE_MATCHES = 3;

/**
 * Where an address is already saved. Mounted once per address, because a
 * disabled query never resolves.
 */
export function DuplicateNotice(props: { url: string; onOpen: () => void }) {
	const { t } = useI18n();
	const {
		apiClient: client,
		capture,
		apiBaseUrl,
		selectedAuthSource,
	} = useAppServices();
	const lookupQuery = useQuery(() => {
		const activeClient = client();
		const { url } = props;
		return {
			queryKey: apiNodeLookupQueryKey(
				{
					apiBaseUrl: apiBaseUrl(),
					selectedAuthSource: selectedAuthSource(),
				},
				url,
			),
			queryFn: async () => {
				if (!activeClient) {
					throw new Error("API client is unavailable");
				}
				return capture.lookupDuplicates({ client: activeClient, url });
			},
			enabled: activeClient !== null,
			// It answers for right now, so nothing about it is worth keeping.
			staleTime: 0,
			gcTime: 0,
		};
	});
	const matches = createMemo(() =>
		lookupQuery.isSuccess ? (lookupQuery.data?.matches ?? []) : [],
	);

	return (
		<Switch>
			<Match when={lookupQuery.isError}>
				<p class="muted text-[0.8125rem]" role="status">
					{t("capture.couldNotCheckWhetherPage")}
				</p>
			</Match>
			<Match when={matches().length > 0}>
				<Notice
					title={
						matches().length === 1
							? t("capture.alreadySaved")
							: t("capture.alreadySavedInCountPlaces", {
									count: matches().length,
								})
					}
					tone={NoticeTone.Info}
				>
					<ul class="mt-0.5 space-y-1">
						<For
							each={matches().slice(0, VISIBLE_MATCHES)}
							keyed={(match) => match.node.id}
						>
							{(match) => (
								<li>
									<Link
										class="text-link"
										onClick={() => props.onOpen()}
										params={{
											libraryId: match().node.libraryId,
											folderId: match().node.parentId ?? undefined,
										}}
										search={{ nodeId: match().node.id }}
										title={t("capture.openInLibraries")}
										to="/libraries/$libraryId/{-$folderId}"
									>
										{displayTitle(match().node, t)}
									</Link>{" "}
									<span class="muted text-[0.8125rem]">
										{t("common.inPlace", {
											place:
												match().path.length > 0
													? match().path.join(" / ")
													: match().libraryName,
										})}
									</span>
								</li>
							)}
						</For>
					</ul>
					<Show when={matches().length > VISIBLE_MATCHES}>
						<p class="caption">
							{t("capture.andCountMore", {
								count: matches().length - VISIBLE_MATCHES,
							})}
						</p>
					</Show>
				</Notice>
			</Match>
		</Switch>
	);
}
