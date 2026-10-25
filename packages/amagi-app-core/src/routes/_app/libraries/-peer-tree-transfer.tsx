import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query";

import { createSignal, Show } from "solid-js";
import { apiLibrariesQueryKey } from "../../../api-client";
import { useAppServices } from "../../../app";
import { useI18n } from "../../../i18n";
import {
	type BookmarkTransferNode,
	materializePeerTree,
	sameOrderedBookmarks,
	snapshotPeerTree,
} from "../../../sync/peer-tree";
import { parseSyncSelection, type SyncDirection } from "../../../sync/preset";
import {
	buildSyncPreviewRequest,
	buildSyncResolutionRequest,
} from "../../../sync/preview";
import type { SyncResolvePlanRequest } from "../../../sync/protocol";
import { MergePreviewTree } from "../-sync/merge-preview-tree";
import { WrapperRootCard } from "../-sync/wrapper-root-card";
import { Exclusions, FolderField } from "../-transfer-parts";
import type { BookmarkTree } from "./-tree-model";

interface Props {
	libraryId: string;
	peerId: string | null;
	folderId: string;
	direction: SyncDirection;
	onApplied: () => Promise<void>;
	read: (
		text: string,
	) => Promise<{ nodes: BookmarkTransferNode[]; warnings: string[] }>;
	write: (nodes: BookmarkTransferNode[]) => void;
	accept: string;
}

export function PeerTreeTransfer(props: Props & { tree: BookmarkTree }) {
	const { t } = useI18n();
	const [folder, setFolder] = createSignal(() => props.folderId);
	return (
		<section class="space-y-3">
			<FolderField
				id="peer-tree-folder"
				tree={props.tree}
				label={t("transfer.syncFolder")}
				value={folder()}
				onChange={setFolder}
			/>
			<Show keyed when={folder()}>
				{(id) => <ScopedTransfer {...props} folderId={id} />}
			</Show>
		</section>
	);
}

function ScopedTransfer(props: Props) {
	const { t } = useI18n();
	const services = useAppServices();
	const cache = useQueryClient();
	const [transientPeer, setTransientPeer] = createSignal<string | null>(null);
	const [excludePaths, setExcludePaths] = createSignal("");
	const [excludeTitles, setExcludeTitles] = createSignal("");
	const [replace, setReplace] = createSignal(false);
	const [pasted, setPasted] = createSignal("");
	const [warnings, setWarnings] = createSignal<string[]>([]);
	const [file, setFile] = createSignal<File | null>(null);
	const sessionKey = Temporal.Now.instant().toString();
	const anchor = () => `scope:${props.libraryId}:${props.folderId}`;
	const key = () =>
		[
			...apiLibrariesQueryKey({
				apiBaseUrl: services.apiBaseUrl(),
				selectedAuthSource: services.selectedAuthSource(),
			}),
			"peer-plan",
			props.peerId ?? sessionKey,
			anchor(),
		] as const;
	const current = useQuery(() => {
		const client = services.apiClient(),
			peerId = props.peerId,
			libraryId = props.libraryId,
			scope = anchor();
		return {
			queryKey: key(),
			staleTime: peerId ? 0 : Number.POSITIVE_INFINITY,
			enabled: !!client,
			queryFn: async () => {
				if (!client) throw new Error("API client unavailable");
				if (!peerId) return null;
				const { bindings } = await client.syncPlans.listSyncBindings({
					peerId,
					libraryId,
				});
				const binding = bindings.find((b) => b.localAnchorExternalId === scope);
				if (!binding) return null;
				const [latest] = await client.listSyncPreviews({
					bindingId: binding.id,
					limit: 1,
				});
				return latest
					? client.syncPlans.getSyncPlan({ planId: latest.id })
					: null;
			},
		};
	});
	const mutation = useMutation(() => ({
		mutationFn: async (
			action:
				| "preview"
				| "apply"
				| "download"
				| "verify"
				| Partial<SyncResolvePlanRequest>,
		) => {
			const client = services.apiClient();
			if (!client) throw new Error("API client unavailable");
			const api = client.syncPlans;
			const queryKey = key(),
				localAnchorExternalId = anchor(),
				{ peerId, libraryId, folderId, direction } = props;
			const planId = current.data?.planId;
			if (action === "preview") {
				const input = file();
				if (!input && !pasted() && (peerId || direction !== "pull"))
					throw new Error("Missing peer tree");
				const content = input ? await input.text() : pasted();
				const { nodes, warnings } = content
					? await props.read(content)
					: { nodes: [], warnings: [] };
				setWarnings(warnings);
				if (warnings.length && direction !== "bidirectional" && replace())
					throw new Error(t("transfer.incompleteReplace"));
				let selectedPeer = peerId ?? transientPeer();
				if (!selectedPeer) {
					const label = t(
						(
							{
								push: "libraries.import",
								pull: "libraries.export",
								bidirectional: "transfer.roundTrip",
							} as const
						)[direction],
					);
					const name = input ? `${label} · ${input.name}` : label;
					selectedPeer = (
						await client.createPeer({
							transient: true,
							name: Array.from(name).slice(0, 80).join(""),
							metadata: {},
						})
					).id;
					setTransientPeer(selectedPeer);
				}
				const binding = await api.upsertSyncBinding({
					peerId: selectedPeer,
					libraryId,
					remoteSubtreeRootId: folderId,
					localAnchorExternalId,
					localAnchorTitle: input?.name ?? "Bookmarks",
					localAnchorKind: "root",
				});
				const plan = await api.previewSyncPlan(
					buildSyncPreviewRequest({
						binding,
						peerId: selectedPeer,
						observationScopedIds: true,
						canCreateSeparators: true,
						directionOverride: direction,
						selection: parseSyncSelection({
							direction,
							paths: excludePaths(),
							titles: excludeTitles(),
							replace: replace(),
						}),
						...snapshotPeerTree({
							nodes,
							anchorId: localAnchorExternalId,
							observationId: Temporal.Now.instant().toString(),
						}),
					}),
				);
				cache.setQueryData(queryKey, plan);
				setTransientPeer(null);
				setFile(null);
				setPasted("");
				return;
			}
			if (!planId) throw new Error("Missing sync plan");
			if (typeof action === "object") {
				cache.setQueryData(
					queryKey,
					await api.resolveSyncPlan({
						planId,
						request: buildSyncResolutionRequest(action),
					}),
				);
				return;
			}
			if (action === "apply") {
				await api.applySyncPlan({ planId, request: { confirm: true } });
				cache.setQueryData(queryKey, await api.getSyncPlan({ planId }));
				await props.onApplied();
				return;
			}
			const output = await api.getPeerTree({ planId }),
				nodes = materializePeerTree(output);
			if (action === "download") {
				props.write(nodes);
				return;
			}
			const input = file();
			if (!input) throw new Error(t("transfer.mismatch"));
			const observation = await props.read(await input.text());
			if (
				observation.warnings.length ||
				!sameOrderedBookmarks(nodes, observation.nodes)
			)
				throw new Error(t("transfer.mismatch"));
			await api.ackSyncPlan({
				planId,
				request: {
					appliedClock: output.appliedClock,
					finalLocalNodes: output.nodes,
					localCreatedMappings: output.createdMappings,
				},
			});
			cache.setQueryData(queryKey, await api.getSyncPlan({ planId }));
		},
	}));
	const run = (action: Parameters<typeof mutation.mutate>[0]) =>
		mutation.mutate(action).then(
			() => true,
			() => false,
		);
	return (
		<fieldset
			disabled={mutation.isPending || current.isPending}
			class="space-y-3"
		>
			<Show when={current.error ?? mutation.error}>
				{(err) => <p role="alert">{err().message}</p>}
			</Show>
			<label class="block">
				{t(
					current.data?.status === "applied"
						? "transfer.newObservation"
						: "transfer.currentExport",
				)}
				<input
					class="file-input w-full"
					type="file"
					accept={props.accept}
					onChange={(e) => {
						setFile(e.currentTarget.files?.[0] ?? null);
						setPasted("");
					}}
				/>
			</label>
			<Show when={current.data?.status !== "applied"}>
				<textarea
					class="textarea w-full"
					aria-label={t("transfer.paste")}
					value={pasted()}
					onInput={(e) => {
						setPasted(e.currentTarget.value);
						setFile(null);
					}}
				/>
			</Show>
			<Exclusions
				idPrefix="peer-tree"
				paths={excludePaths()}
				titles={excludeTitles()}
				onPathsChange={setExcludePaths}
				onTitlesChange={setExcludeTitles}
			/>
			<Show when={props.direction !== "bidirectional"}>
				<label>
					<input
						type="checkbox"
						checked={replace()}
						onChange={(e) => setReplace(e.currentTarget.checked)}
					/>{" "}
					{t("transfer.replaceDestination")}
				</label>
			</Show>
			<Show when={warnings().length}>
				<p role="status">{warnings().join(" · ")}</p>
			</Show>

			<button
				class="btn btn-sm"
				type="button"
				disabled={
					!file() && !pasted() && (!!props.peerId || props.direction !== "pull")
				}
				onClick={() => void run("preview")}
			>
				{t("transfer.previewMerge")}
			</button>
			<Show when={current.data}>
				{(plan) => (
					<>
						<Show when={plan().status === "draft" || plan().status === "ready"}>
							<Show when={plan().wrapperRootSuggestion}>
								{(s) => (
									<WrapperRootCard
										suggestion={s()}
										busy={mutation.isPending}
										onReset={() =>
											void run({ resetItemIds: [s().suggestionId] })
										}
										onDecide={(wrapperDecision) =>
											void run({ wrapperDecision })
										}
									/>
								)}
							</Show>
							<MergePreviewTree
								plan={plan()}
								busy={mutation.isPending}
								onDecide={(item) => run({ itemResolutions: [item] })}
								onBulk={(kind) =>
									void run({ bulkAction: { kind, conflictKindFilter: null } })
								}
								onClearResolutions={() => void run({ clearResolutions: true })}
								onReset={(id) => void run({ resetItemIds: [id] })}
							/>
							<button
								type="button"
								class="btn btn-primary btn-sm"
								disabled={plan().status !== "ready"}
								onClick={() => void run("apply")}
							>
								{t("transfer.applyMerge")}
							</button>
						</Show>
						<Show when={plan().status === "applied"}>
							<button
								type="button"
								class="btn btn-sm"
								onClick={() => void run("download")}
							>
								{t("transfer.downloadMerged")}
							</button>
							<button
								type="button"
								class="btn btn-sm"
								disabled={!file()}
								onClick={() => void run("verify")}
							>
								{t("transfer.verify")}
							</button>
						</Show>
						<Show when={plan().status === "acked"}>
							<p role="status">{t("transfer.verified")}</p>
						</Show>
					</>
				)}
			</Show>
		</fieldset>
	);
}
