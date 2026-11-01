import type { JSX } from "@solidjs/web";
import { useQuery } from "@tanstack/solid-query";
import { createMemo, For, Match, Show, Switch } from "solid-js";
import {
	apiLibraryTreeQueryKey,
	type NormalLibrary,
} from "../../../api-client";
import { useAppServices } from "../../../app";
import { Field } from "../../../components/ui/field";
import { SegmentedControl } from "../../../components/ui/segmented-control";
import { StatusText, StatusTone } from "../../../components/ui/status-text";
import { Timestamp } from "../../../components/ui/timestamp";
import { useI18n } from "../../../i18n";
import {
	type BookmarkAnchor,
	BookmarkAnchorKind,
	type SyncBindingInput,
	SyncDirection,
	type SyncPeerBindingView,
	syncDirectionSchema,
} from "../../../sync";
import { draftSchema, useDraft } from "../../../view-session";
import { FolderField } from "../-transfer-parts";
import { BookmarkTree } from "../libraries/-tree-model";
import { anchorKindLabels } from "./merge-plan-labels";
import { directionOptions } from "./sync-labels";

/** `null` keeps the current binding value. */
const bindingSchema = draftSchema({
	libraryId: "string | null",
	remoteRootId: "string | null",
	direction: syncDirectionSchema.or("null"),
});
type BindingDraft = typeof bindingSchema.infer.base;

const emptyDraft: BindingDraft = {
	libraryId: null,
	remoteRootId: null,
	direction: null,
};

/** One browser folder and the library folder it is kept in step with. */
export function PeerBindingBar(props: {
	/** Parents come before their children. */
	anchors: readonly BookmarkAnchor[];
	bindings: readonly SyncPeerBindingView[];
	/** Normal libraries only; vaults never sync. */
	libraries: readonly NormalLibrary[];
	busy: boolean;
	/** The chosen browser folder; `null` until one is chosen. */
	anchorId: string | null;
	onAnchorChange: (anchorId: string) => void;
	/** The link is being changed, so a preview of it no longer applies. */
	onEdit: () => void;
	onSave: (binding: SyncBindingInput) => Promise<boolean>;
	onUnlink: (binding: SyncPeerBindingView) => void;
	onPreview: (binding: SyncPeerBindingView) => void;
	/** Other ways to act on the link, beside the buttons every link has. */
	extraActions?: JSX.Element;
	/** What narrows this run, between the link and its actions. */
	children?: JSX.Element;
}) {
	const { t } = useI18n();
	const bindingForm = useDraft(() => ({
		key: "link",
		schema: bindingSchema,
		base: emptyDraft,
	}));
	const draft = bindingForm.values;
	const change = (patch: Partial<BindingDraft>) => {
		bindingForm.change(patch);
		props.onEdit();
	};

	const anchor = createMemo(() => {
		const { anchorId } = props;
		const linkedIds = new Set(
			props.bindings.map((binding) => binding.localAnchorExternalId),
		);
		return (
			props.anchors.find((candidate) => candidate.id === anchorId) ??
			props.anchors.find((candidate) => linkedIds.has(candidate.id)) ??
			props.anchors.find(
				(candidate) => candidate.preferred && candidate.canWriteDescendants,
			) ??
			props.anchors.find((candidate) => candidate.canWriteDescendants) ??
			props.anchors.find((candidate) => candidate.canReadChildren) ??
			null
		);
	});
	const binding = createMemo(
		() =>
			props.bindings.find(
				(candidate) => candidate.localAnchorExternalId === anchor()?.id,
			) ?? null,
	);
	const library = createMemo(() => {
		const libraryId = draft().libraryId ?? binding()?.libraryId;
		return (
			props.libraries.find((candidate) => candidate.id === libraryId) ??
			(libraryId == null ? props.libraries[0] : null) ??
			null
		);
	});
	const remoteRootId = createMemo(() => {
		const linked = binding();
		return (
			draft().remoteRootId ??
			(linked?.libraryId === library()?.id
				? (linked?.remoteSubtreeRootId ?? null)
				: null)
		);
	});
	const direction = createMemo(
		() =>
			draft().direction ?? binding()?.direction ?? SyncDirection.Bidirectional,
	);
	// The browser's root can be read but takes no bookmarks of its own.
	const allowsDirection = (candidate: SyncDirection) =>
		candidate === SyncDirection.Push
			? !!anchor()?.canReadChildren
			: !!anchor()?.canWriteDescendants;
	const saved = createMemo(() => {
		const linked = binding();
		return (
			linked !== null &&
			linked.libraryId === library()?.id &&
			linked.remoteSubtreeRootId === remoteRootId() &&
			linked.direction === direction()
		);
	});
	const folderLabels = createMemo(() => {
		const byId = new Map<
			string,
			{ depth: number; title: string; path: string }
		>();
		for (const { id, parentId, rootKind, title } of props.anchors) {
			const parent = parentId === null ? undefined : byId.get(parentId);
			const label =
				rootKind === BookmarkAnchorKind.Root
					? t("sync.everythingInThisBrowser")
					: title.trim() ||
						(rootKind === BookmarkAnchorKind.Folder
							? t("libraries.untitledFolder")
							: t(anchorKindLabels[rootKind]));
			byId.set(id, {
				depth: parent ? parent.depth + 1 : 0,
				title: label,
				path: parent ? `${parent.path} / ${label}` : label,
			});
		}
		return byId;
	});

	return (
		<form
			aria-label={t("syncPlan.linkedFolder")}
			class="form-stack"
			onSubmit={(event) => {
				event.preventDefault();
				const linked = binding();
				const chosenAnchor = anchor();
				const chosenLibrary = library();
				if (!allowsDirection(direction())) return;
				if (linked && saved()) {
					props.onPreview(linked);
					return;
				}
				if (!chosenAnchor || !chosenLibrary) {
					return;
				}
				void props
					.onSave({
						libraryId: chosenLibrary.id,
						profileId: linked?.profileId ?? null,
						remoteSubtreeRootId: remoteRootId(),
						localAnchorExternalId: chosenAnchor.id,
						localAnchorTitle: chosenAnchor.title,
						direction: direction(),
						enabled: true,
					})
					.then((succeeded) => {
						if (succeeded) {
							bindingForm.reset();
							props.onAnchorChange(chosenAnchor.id);
						}
					});
			}}
		>
			{/* Reads as a sentence: this browser folder, this way, that Amagi folder. */}
			<div class="link-flow">
				<Field
					for="sync-plan-anchor"
					hint={
						<Show when={anchor()}>
							{(current) => (
								<span class="break-words">
									{folderLabels().get(current().id)?.path}
								</span>
							)}
						</Show>
					}
					label={t("sync.browserFolder")}
				>
					<select
						class="select w-full"
						disabled={props.busy}
						id="sync-plan-anchor"
						onChange={(event) => {
							change(emptyDraft);
							props.onAnchorChange(event.currentTarget.value);
						}}
						value={anchor()?.id ?? ""}
					>
						<For each={props.anchors} keyed={(candidate) => candidate.id}>
							{(candidate) => (
								<option value={candidate().id}>
									{"\u2003".repeat(
										folderLabels().get(candidate().id)?.depth ?? 0,
									)}
									{folderLabels().get(candidate().id)?.title}
								</option>
							)}
						</For>
					</select>
				</Field>
				<div class="link-direction">
					<SegmentedControl
						legend={t("common.direction")}
						name="sync-plan-direction"
						onChange={(next) => change({ direction: next })}
						options={directionOptions.map(({ value, label }) => ({
							value,
							label: t(label),
							disabled: props.busy || !allowsDirection(value),
						}))}
						showLegend
						value={direction()}
					/>
				</div>
				<div class="link-target">
					<Field for="sync-plan-library" label={t("sync.amagiLibrary")}>
						<select
							class="select w-full"
							disabled={props.busy}
							id="sync-plan-library"
							onChange={(event) =>
								change({
									libraryId: event.currentTarget.value,
									remoteRootId: null,
								})
							}
							value={library()?.id ?? ""}
						>
							<For each={props.libraries} keyed={(candidate) => candidate.id}>
								{(candidate) => (
									<option value={candidate().id}>{candidate().name}</option>
								)}
							</For>
						</select>
					</Field>
					{/* Mounted per library: a query without one would never resolve. */}
					<Show keyed when={library()?.id}>
						{(libraryId) => (
							<RemoteRootField
								libraryId={libraryId}
								onChange={(id) => change({ remoteRootId: id })}
								remoteRootId={remoteRootId()}
							/>
						)}
					</Show>
				</div>
			</div>
			<Show
				when={
					direction() !== SyncDirection.Push && anchor()?.canWriteDescendants
				}
			>
				<div class="muted space-y-1 text-[0.8125rem]">
					<p>{t("transfer.nativeProtection")}</p>
					<Show when={anchor()?.supportsSeparators === false}>
						<p>{t("transfer.skipSeparators")}</p>
					</Show>
					<Show when={!anchor()?.canWriteChildren}>
						<p>{t("syncPlan.fixedRoot")}</p>
					</Show>
				</div>
			</Show>
			{props.children}
			<div class="flex flex-wrap items-center gap-x-(--cluster-gap) gap-y-3 divided-section">
				<p aria-live="polite" class="min-w-0 flex-1 basis-48">
					<Show
						fallback={
							<StatusText
								label={t("syncPlan.notLinkedYet")}
								tone={StatusTone.Idle}
							/>
						}
						when={binding()}
					>
						{(linked) => (
							<>
								<StatusText
									label={
										linked().baseClock > 0
											? t("syncPlan.syncedAtClock", {
													clock: linked().baseClock,
												})
											: t("syncPlan.initialReconcile")
									}
									title={
										linked().baseClock > 0
											? undefined
											: t("syncPlan.initialReconcileHint")
									}
									tone={
										linked().baseClock > 0 ? StatusTone.Ok : StatusTone.Idle
									}
								/>
								<Show when={linked().lastSyncedAt}>
									{(lastSyncedAt) => (
										<span class="muted ml-2 text-[0.8125rem]">
											<Timestamp fallback="" value={lastSyncedAt()} />
										</span>
									)}
								</Show>
							</>
						)}
					</Show>
				</p>
				<div class="action-group">
					{props.extraActions}
					<Show when={binding()}>
						{(linked) => (
							<button
								class="btn btn-ghost"
								disabled={props.busy}
								onClick={() => props.onUnlink(linked())}
								type="button"
							>
								{t("syncPlan.unlink")}
							</button>
						)}
					</Show>
					<button
						class="btn btn-primary"
						disabled={
							props.busy ||
							anchor() === null ||
							library() === null ||
							!allowsDirection(direction())
						}
						type="submit"
					>
						<Switch fallback={t("syncPlan.linkFolder")}>
							<Match when={saved()}>{t("syncPlan.previewMerge")}</Match>
							<Match when={binding()}>{t("syncPlan.saveLink")}</Match>
						</Switch>
					</button>
				</div>
			</div>
		</form>
	);
}

function RemoteRootField(props: {
	libraryId: string;
	/** `null` stands for the library's own root. */
	remoteRootId: string | null;
	onChange: (folderId: string) => void;
}) {
	const { t } = useI18n();
	const {
		apiClient: client,
		apiBaseUrl,
		selectedAuthSource,
	} = useAppServices();
	const treeQuery = useQuery(() => {
		const activeClient = client();
		const { libraryId } = props;
		return {
			queryKey: apiLibraryTreeQueryKey(
				{ apiBaseUrl: apiBaseUrl(), selectedAuthSource: selectedAuthSource() },
				libraryId,
			),
			queryFn: async () => {
				if (!activeClient) {
					throw new Error("API client is unavailable");
				}
				return activeClient.getLibraryTree(libraryId);
			},
			enabled: activeClient !== null,
		};
	});
	const tree = createMemo(() =>
		treeQuery.isSuccess &&
		treeQuery.data?.library.id === props.libraryId &&
		treeQuery.data.library.kind === "normal"
			? new BookmarkTree(treeQuery.data?.nodes ?? [])
			: null,
	);

	return (
		<Switch>
			<Match when={treeQuery.error}>
				{(error) => (
					<p class="text-[0.8125rem] text-error" role="alert">
						{`${t("common.libraryCouldNotLoaded")} ${error().message}`}
					</p>
				)}
			</Match>
			<Match when={treeQuery.isLoading}>
				<p class="muted" role="status">
					{t("sync.loadingTheLibrarysFolders")}
				</p>
			</Match>
			<Match when={tree()}>
				{(currentTree) => (
					<FolderField
						id="sync-plan-remote-root"
						label={t("sync.amagiFolder")}
						onChange={(folderId) => props.onChange(folderId)}
						tree={currentTree()}
						value={props.remoteRootId ?? currentTree().root?.id ?? ""}
					/>
				)}
			</Match>
		</Switch>
	);
}
