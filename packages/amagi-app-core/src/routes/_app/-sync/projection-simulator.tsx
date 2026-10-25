import Ban from "@lucide/solid/icons/ban";
import Check from "@lucide/solid/icons/check";
import Lock from "@lucide/solid/icons/lock";
import { useMutation, useQuery } from "@tanstack/solid-query";
import { cloneDeep } from "es-toolkit/object";
import { isEqual } from "es-toolkit/predicate";
import {
	createMemo,
	createSignal,
	deep,
	For,
	Match,
	Show,
	Switch,
	snapshot,
} from "solid-js";
import type {
	AppCoreSimulatedNodeView,
	AppCoreSimulatedTargetMatchView,
	AppCoreSimulateSyncProfileView,
	SyncProfileDetailView,
	SyncProfileRuleView,
} from "../../../api-client";
import {
	AppCoreNodeProjection,
	apiLibrariesQueryKey,
	apiSyncPeersQueryKey,
	apiVaultLibrariesQueryKey,
} from "../../../api-client";
import { useAppServices } from "../../../app";
import { Field } from "../../../components/ui/field";
import { Notice, NoticeTone } from "../../../components/ui/notice";
import { StatusText, StatusTone } from "../../../components/ui/status-text";
import { useI18n } from "../../../i18n";
import { peerLabels } from "../-peer-labels";

import { NodeTile } from "../libraries/-node-glyph";
import {
	describeMatch,
	directionLabels,
	libraryProjectionLabels,
	nodeProjectionLabels,
} from "./sync-labels";

/** Deeper levels stop indenting, or titles would run out of room. */
const MAX_INDENT = 8;

interface NodeBranch {
	node: AppCoreSimulatedNodeView;
	children: NodeBranch[];
}

interface SimulationRun {
	/** The rules it ran against, which may have been edited since. */
	profile: SyncProfileDetailView;
	result: AppCoreSimulateSyncProfileView;
}

/** Asks the server where a library's items land; it decides, this only shows. */
export function ProjectionSimulator(props: { profile: SyncProfileDetailView }) {
	const { t } = useI18n();
	const {
		apiClient: client,
		apiBaseUrl,
		selectedAuthSource,
	} = useAppServices();
	const [pickedLibraryId, setPickedLibraryId] = createSignal<string | null>(
		null,
	);
	const [peerId, setPeerId] = createSignal("");
	const [lastRun, setLastRun] = createSignal<SimulationRun | null>(null);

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
	// Names only; a simulation says why a vault never syncs.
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
		};
	});
	const peersQuery = useQuery(() => {
		const activeClient = client();
		return {
			queryKey: apiSyncPeersQueryKey(connectionOptions()),
			queryFn: async () => {
				if (!activeClient) {
					throw new Error("API client is unavailable");
				}
				return activeClient.listSyncPeers();
			},
			enabled: activeClient !== null,
		};
	});

	const libraries = createMemo(() => [
		...(librariesQuery.isSuccess ? (librariesQuery.data ?? []) : []).map(
			({ id, name }) => ({ id, label: name }),
		),
		...(vaultsQuery.isSuccess ? (vaultsQuery.data ?? []) : []).map(
			({ id, name }) => ({ id, label: t("sync.nameVault", { name }) }),
		),
	]);
	const peers = createMemo(() =>
		peersQuery.isSuccess ? (peersQuery.data ?? []) : [],
	);
	const labels = createMemo(() => peerLabels(peers()));
	const libraryId = createMemo(
		() =>
			libraries().find((library) => library.id === pickedLibraryId())?.id ??
			libraries()[0]?.id ??
			"",
	);
	const choicesError = () =>
		librariesQuery.error ?? vaultsQuery.error ?? peersQuery.error;

	const simulateMutation = useMutation(() => ({
		mutationFn: async (input: {
			profile: SyncProfileDetailView;
			libraryId: string;
			peerId: string;
		}): Promise<SimulationRun> => {
			const activeClient = client();
			if (!activeClient) {
				throw new Error("API client is unavailable");
			}
			return {
				profile: input.profile,
				result: await activeClient.simulateSyncProfile(input.profile.id, {
					libraryId: input.libraryId,
					...(input.peerId ? { peerId: input.peerId } : {}),
				}),
			};
		},
		onSuccess: (run) => {
			setLastRun(run);
		},
	}));

	const run = createMemo(() => {
		const current = lastRun();
		return current?.profile.id === props.profile.id ? current : null;
	});
	const runError = () =>
		simulateMutation.variables?.profile.id === props.profile.id
			? simulateMutation.error
			: null;

	return (
		<>
			<form
				class="grid items-end gap-3 @min-[34rem]/profile:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
				onSubmit={(event) => {
					event.preventDefault();
					simulateMutation
						.mutate({
							// Query data changes in place.
							profile: cloneDeep(snapshot(props.profile)),
							libraryId: libraryId(),
							peerId: peerId(),
						})
						.catch(() => undefined);
				}}
			>
				<Field for="sync-simulate-library" label={t("sync.libraryToSimulate")}>
					<select
						class="select select-sm w-full"
						disabled={libraries().length === 0}
						id="sync-simulate-library"
						onChange={(event) => setPickedLibraryId(event.currentTarget.value)}
						value={libraryId()}
					>
						<For each={libraries()} keyed={(library) => library.id}>
							{(library) => (
								<option value={library().id}>{library().label}</option>
							)}
						</For>
					</select>
				</Field>
				<Field for="sync-simulate-peer" label={t("sync.peerOptional")}>
					<select
						class="select select-sm w-full"
						id="sync-simulate-peer"
						onChange={(event) => setPeerId(event.currentTarget.value)}
						value={peerId()}
					>
						<option value="">{t("sync.noPeer")}</option>
						<For each={peers()} keyed={(entry) => entry.id}>
							{(entry) => (
								<option value={entry().id}>{labels().get(entry().id)}</option>
							)}
						</For>
					</select>
				</Field>
				<button
					class="btn btn-tint btn-sm justify-self-start"
					disabled={simulateMutation.isPending || libraryId() === ""}
					type="submit"
				>
					{simulateMutation.isPending
						? t("sync.simulating")
						: t("sync.simulate")}
				</button>
			</form>
			<Show when={choicesError()}>
				{(error) => (
					<div class="mt-4">
						<Notice
							actions={
								<button
									class="btn btn-sm"
									onClick={() => {
										void librariesQuery.refetch();
										void vaultsQuery.refetch();
										void peersQuery.refetch();
									}}
									type="button"
								>
									{t("common.retry")}
								</button>
							}
							title={t("sync.someChoicesCouldNotLoaded")}
							tone={NoticeTone.Error}
						>
							{error().message}
						</Notice>
					</div>
				)}
			</Show>
			<Show when={runError()}>
				{(error) => (
					<div class="mt-4">
						<Notice
							title={t("sync.simulationCouldNotMade")}
							tone={NoticeTone.Error}
						>
							{error().message}
						</Notice>
					</div>
				)}
			</Show>
			<Show when={run()}>
				{(current) => (
					<SimulationResult
						profile={current().profile}
						result={current().result}
						stale={!isEqual(current().profile, deep(props.profile))}
					/>
				)}
			</Show>
		</>
	);
}

function SimulationResult(props: {
	profile: SyncProfileDetailView;
	result: AppCoreSimulateSyncProfileView;
	stale: boolean;
}) {
	const { t } = useI18n();
	const rulesById = createMemo(
		() => new Map(props.profile.rules.map((rule) => [rule.id, rule])),
	);
	const branches = createMemo(() => arrangeNodes(props.result.nodes));

	return (
		<section
			aria-label={t("sync.simulationResult")}
			class="mt-4 space-y-4 border-hairline border-t pt-4"
		>
			<div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
				<h3 class="section-title break-words">{props.result.libraryName}</h3>
				<p class="muted text-[0.8125rem]">
					{t("sync.libraryProjectionDirectionDirection", {
						projection: libraryProjectionLabels[props.result.libraryProjection]
							? t(libraryProjectionLabels[props.result.libraryProjection])
							: props.result.libraryProjection,
						direction: t(
							directionLabels[props.result.defaultDirection],
						).toLowerCase(),
					})}
				</p>
			</div>
			<Show when={props.stale}>
				<Notice tone={NoticeTone.Warning}>
					{t("sync.profileChangedAfterSimulationSimulate")}
				</Notice>
			</Show>
			<Show when={props.result.targetMatch}>
				{(match) => <TargetMatch match={match()} />}
			</Show>
			<Show
				fallback={
					<Notice title={t("sync.vaultsNeverSync")} tone={NoticeTone.Info}>
						{t("sync.libraryVaultSoEveryProfile")}
					</Notice>
				}
				when={!props.result.vaultExcluded}
			>
				<dl class="grid max-w-sm grid-cols-3 gap-4">
					<SummaryCount
						label={t("sync.included")}
						value={props.result.summary.includedCount}
					/>
					<SummaryCount
						label={t("sync.readonly")}
						value={props.result.summary.readonlyCount}
					/>
					<SummaryCount
						label={t("sync.excluded")}
						value={props.result.summary.excludedCount}
					/>
				</dl>
				<Show
					fallback={<p class="muted">{t("sync.thisLibraryIsEmpty")}</p>}
					when={branches().length > 0}
				>
					<div
						class="-mx-2 max-h-112 overflow-y-auto"
						// Keyboard users have to be able to scroll it.
						tabindex={0}
					>
						<NodeBranches
							branches={branches()}
							depth={0}
							label={t("sync.simulatedItems")}
							rulesById={rulesById()}
						/>
					</div>
				</Show>
			</Show>
		</section>
	);
}

function SummaryCount(props: { label: string; value: number }) {
	return (
		<div class="flex flex-col-reverse">
			<dt class="muted text-xs">{props.label}</dt>
			<dd class="font-semibold text-lg tabular-nums leading-tight">
				{props.value}
			</dd>
		</div>
	);
}

function TargetMatch(props: { match: AppCoreSimulatedTargetMatchView }) {
	const { t } = useI18n();
	return (
		<p class="text-[0.8125rem]">
			<StatusText
				label={
					props.match.isSelectedProfile
						? t("sync.selectedProfileScore", {
								score: props.match.score,
							})
						: props.match.matched
							? t("sync.otherProfileSelected", {
									score: props.match.score,
								})
							: t("sync.peerDoesNotMatch")
				}
				tone={props.match.isSelectedProfile ? StatusTone.Ok : StatusTone.Idle}
				wrap
			/>
		</p>
	);
}

function ProjectionBadge(props: { projection: AppCoreNodeProjection }) {
	const { t } = useI18n();
	return (
		<span class="projection-badge" data-projection={props.projection}>
			<Switch fallback={<Ban aria-hidden="true" />}>
				<Match when={props.projection === AppCoreNodeProjection.Include}>
					<Check aria-hidden="true" />
				</Match>
				<Match when={props.projection === AppCoreNodeProjection.Readonly}>
					<Lock aria-hidden="true" />
				</Match>
			</Switch>
			{nodeProjectionLabels[props.projection]
				? t(nodeProjectionLabels[props.projection])
				: props.projection}
		</span>
	);
}

function NodeBranches(props: {
	branches: readonly NodeBranch[];
	depth: number;
	label?: string;
	rulesById: ReadonlyMap<string, SyncProfileRuleView>;
}) {
	const { t } = useI18n();
	return (
		<ul aria-label={props.label}>
			<For each={props.branches} keyed={(branch) => branch.node.nodeId}>
				{(branch) => {
					const node = () => branch().node;
					return (
						<li>
							<div
								class="row flex-wrap gap-x-3 gap-y-0.5 py-1 pr-2 [contain-intrinsic-size:auto_2.25rem] [content-visibility:auto]"
								style={{
									"padding-inline-start": `${0.5 + Math.min(props.depth, MAX_INDENT)}rem`,
								}}
							>
								<NodeTile type={node().nodeType} url={node().url} />
								<span
									class={[
										"min-w-32 flex-1 truncate",
										{
											muted:
												node().projection === AppCoreNodeProjection.Exclude,
										},
									]}
									title={node().url ?? node().path.join("/")}
								>
									{node().title ||
										(node().nodeType === "separator"
											? t("common.separator")
											: t("common.untitled"))}
								</span>
								<span
									class={[
										"min-w-0 truncate text-xs",
										node().matchedRuleId === null ? "muted" : "font-semibold",
									]}
								>
									{describeMatch(
										node().matchedBy,
										props.rulesById.get(node().matchedRuleId ?? ""),
										t,
									)}
								</span>
								<ProjectionBadge projection={node().projection} />
							</div>
							<Show when={branch().children.length > 0}>
								<NodeBranches
									branches={branch().children}
									depth={props.depth + 1}
									rulesById={props.rulesById}
								/>
							</Show>
						</li>
					);
				}}
			</For>
		</ul>
	);
}

/** Puts children under their parents, keeping the server's order among siblings. */
function arrangeNodes(
	nodes: readonly AppCoreSimulatedNodeView[],
): NodeBranch[] {
	const branches = new Map<string, NodeBranch>(
		nodes.map((node) => [node.nodeId, { node, children: [] }]),
	);
	const roots: NodeBranch[] = [];
	for (const branch of branches.values()) {
		const siblings =
			branches.get(branch.node.parentId ?? "")?.children ?? roots;
		siblings.push(branch);
	}
	return roots;
}
