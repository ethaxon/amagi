import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query";
import { createMemo, createSignal, For, Show } from "solid-js";
import { apiLibrariesQueryKey } from "../../../api-client";
import { useAppServices } from "../../../app";
import type { DocumentFormat } from "../../../bookmarks/codec";
import {
	type BookmarkWritePolicy,
	type BookmarkWriteTarget,
	bookmarkWritePolicySchema,
} from "../../../bookmarks/write-policy";
import type { BookmarkWriteRisks } from "../../../bookmarks/write-policy/risks";
import { ConfirmDialog } from "../../../components/ui/dialog";
import { CheckboxField, Field } from "../../../components/ui/field";
import { useI18n } from "../../../i18n";
import {
	FileBookmarkSync,
	type FileObservation,
	FileSyncError,
	scopeFileObservation,
} from "../../../sync/file-bookmark-sync";
import {
	describeFilePreview,
	type FilePreviewReference,
	filePlanSettings,
	filePreviewReferenceSchema,
	matchesFilePreview,
} from "../../../sync/file-plan";
import type { BookmarkTransferNode } from "../../../sync/peer-tree";
import { parseSyncSelection, type SyncDirection } from "../../../sync/preset";
import type { SyncResolvePlanRequest } from "../../../sync/protocol";
import { draftSchema, useDraft, useViewState } from "../../../view-session";
import { MergePreviewTree } from "../-sync/merge-preview-tree";
import { WrapperRootCard } from "../-sync/wrapper-root-card";
import { Exclusions, FolderField } from "../-transfer-parts";
import { BookmarkWritePolicyFields } from "./-bookmark-write-policy-fields";
import type { BookmarkTree } from "./-tree-model";

const scopeSchema = draftSchema({
	excludePaths: "string",
	excludeTitles: "string",
	replace: "boolean",
	override: bookmarkWritePolicySchema.or("null"),
});
const fileSyncMessages = {
	invalidWrapper: "transfer.invalidWrapper",
	incompleteReplace: "transfer.incompleteReplace",
	ambiguous: "transfer.ambiguous",
	mismatch: "transfer.mismatch",
	previewAgain: "transfer.previewAgain",
} as const satisfies Record<FileSyncError["code"], string>;

interface Props {
	inputFormat: string;
	outputFormat: DocumentFormat;
	suggestedTarget: BookmarkWriteTarget;
	libraryId: string;
	peerId: string | null;
	folderId: string;
	direction: SyncDirection;
	onApplied: () => Promise<void>;
	read: (text: string) => Promise<FileObservation>;
	write: (nodes: BookmarkTransferNode[]) => void;
	accept: string;
}

export function PeerTreeTransfer(
	props: Props & {
		tree: BookmarkTree;
		onFolderChange: (folderId: string) => void;
	},
) {
	const { t } = useI18n();

	return (
		<section class="control-stack">
			<FolderField
				id="peer-tree-folder"
				tree={props.tree}
				label={t("transfer.syncFolder")}
				value={props.folderId}
				onChange={props.onFolderChange}
			/>
			<Show
				keyed
				when={props.folderId}
				fallback={<p role="alert">{t("transfer.folderMissing")}</p>}
			>
				{(id) => <ScopedTransfer {...props} folderId={id} />}
			</Show>
		</section>
	);
}

function WriteWarnings(props: { risks: BookmarkWriteRisks }) {
	const { t } = useI18n();
	return (
		<div class="space-y-1 break-words" role="alert">
			<Show when={props.risks.duplicateTitle !== null}>
				<p>
					{t("transfer.duplicateTitle", {
						title: props.risks.duplicateTitle || t("syncPlan.untitled"),
					})}
				</p>
			</Show>
			<Show when={props.risks.movesToFavorites}>
				<p>{t("transfer.favoritesRedirect")}</p>
			</Show>
			<Show when={props.risks.dropsSeparators}>
				<p>{t("transfer.separatorLoss")}</p>
			</Show>
			<p>{t("transfer.preserveTree")}</p>
		</div>
	);
}

function ScopedTransfer(props: Props) {
	const { t } = useI18n();
	const services = useAppServices();
	const cache = useQueryClient();

	const scope = useDraft(() => ({
		key: ["scope", props.folderId, props.peerId, props.direction],
		schema: scopeSchema,
		base: {
			excludePaths: "",
			excludeTitles: "",
			replace: false,
			override: null as BookmarkWritePolicy | null,
		},
	}));
	const [excludePaths, setExcludePaths] = scope.field("excludePaths");
	const [excludeTitles, setExcludeTitles] = scope.field("excludeTitles");
	const [replace, setReplace] = scope.field("replace");
	const [reference, setReference] = useViewState(() => ({
		key: ["file-preview", props.folderId, props.peerId, props.direction],
		initial: null as FilePreviewReference | null,
		schema: filePreviewReferenceSchema,
	}));
	const selectionForPreview = () =>
		parseSyncSelection({
			direction: props.direction,
			paths: excludePaths(),
			titles: excludeTitles(),
			replace: replace(),
		});
	const [pasted, setPasted] = createSignal("");
	const [warnings, setWarnings] = createSignal<string[]>([]);
	const [file, setFile] = createSignal<File | null>(null);
	const sessionKey = Temporal.Now.instant().toString();
	const sync = createMemo(() => {
		const client = services.apiClient();
		return client
			? new FileBookmarkSync({
					client,
					libraryId: props.libraryId,
					folderId: props.folderId,
					peerId: props.peerId,
				})
			: null;
	});
	const key = () =>
		[
			...apiLibrariesQueryKey({
				apiBaseUrl: services.apiBaseUrl(),
				selectedAuthSource: services.selectedAuthSource(),
			}),
			"peer-plan",
			props.peerId ?? sessionKey,
			sync()?.anchorId,
		] as const;
	const current = useQuery(() => {
		const session = sync();
		return {
			queryKey: key(),
			staleTime: props.peerId ? 0 : Number.POSITIVE_INFINITY,
			enabled: !!session,
			queryFn: () => session?.readBindingPlan() ?? Promise.resolve(null),
		};
	});
	const [override, setOverride] = scope.field("override");
	const [unwrap, setUnwrap] = createSignal(false);
	const settings = createMemo(() =>
		filePlanSettings({
			plan: current.data,
			direction: props.direction,
			override: override(),
			suggestedTarget: props.suggestedTarget,
			hasInput: !!(file() || pasted()),
			peerId: props.peerId,
		}),
	);
	const matchesPreview = () =>
		settings().writePolicyMatches &&
		matchesFilePreview({
			plan: current.data,
			reference: reference(),
			selection: selectionForPreview(),
			inputFormat: props.inputFormat,
			outputFormat: props.outputFormat,
		});
	const preview = createMemo(() =>
		describeFilePreview({ plan: current.data, format: props.outputFormat }),
	);
	// Folder choices only apply to the exact decoded observation and scope.
	const source = createMemo(() => ({
		file: file(),
		paste: pasted(),
		unwrap: unwrap(),
		format: props.inputFormat,
	}));
	const [inspected, setInspected] = createSignal<{
		source: ReturnType<typeof source>;
		nodes: BookmarkTransferNode[];
		warnings: string[];
		toolbar: number | null;
	} | null>(null);
	const inspection = createMemo(() => {
		const decoded = inspected();
		return settings().canAssignToolbar && decoded?.source === source()
			? decoded
			: null;
	});
	const [pendingDownload, setPendingDownload] = createSignal<{
		nodes: BookmarkTransferNode[];
		risks: BookmarkWriteRisks;
	} | null>(null);
	const mutation = useMutation(() => ({
		mutationFn: async (
			action:
				| "preview"
				| "inspectFolders"
				| "apply"
				| "download"
				| "verify"
				| Partial<SyncResolvePlanRequest>,
		) => {
			const session = sync();
			if (!session) throw new Error("API client unavailable");
			const queryKey = key(),
				plan = current.data,
				direction = props.direction;
			if (action === "preview" || action === "inspectFolders") {
				const input = file(),
					observationSource = source(),
					inspectedInput = inspection();
				if (!settings().canPreview) throw new FileSyncError("previewAgain");
				const chosen = settings().policy;
				const selection = selectionForPreview();
				const inputFormat = props.inputFormat,
					outputFormat = props.outputFormat;
				const { nodes, warnings } =
					inspectedInput ??
					(input || pasted()
						? scopeFileObservation({
								observation: await props.read(
									input ? await input.text() : pasted(),
								),
								unwrap: observationSource.unwrap,
							})
						: { nodes: [], warnings: [] });
				if (observationSource !== source()) return;
				setWarnings(warnings);
				if (action === "inspectFolders") {
					setInspected({
						source: observationSource,
						nodes,
						warnings,
						toolbar: null,
					});
					return;
				}
				const label = t(
					(
						{
							push: "libraries.import",
							pull: "libraries.export",
							bidirectional: "transfer.roundTrip",
						} as const
					)[direction],
				);
				const next = await session.preview({
					input: { nodes, warnings },
					toolbarIndex: inspectedInput?.toolbar ?? null,
					filename: input?.name,
					transientLabel: label,
					direction,
					selection,
					policy: chosen,
					previous: plan,
				});
				cache.setQueryData(queryKey, next);
				if (
					observationSource !== source() ||
					direction !== props.direction ||
					session !== sync()
				)
					return;
				setReference({
					planId: next.planId,
					bindingId: next.bindingId,
					remoteClock: next.remoteClock,
					inputFormat,
					outputFormat,
					selection,
				});
				setInspected(null);
				setOverride(null);
				setUnwrap(false);
				setFile(null);
				setPasted("");
				return;
			}
			if (!plan) throw new FileSyncError("previewAgain");
			const { planId } = plan;
			if (typeof action === "object" || action === "apply") {
				if (!matchesPreview()) throw new FileSyncError("previewAgain");
				cache.setQueryData(
					queryKey,
					action === "apply"
						? await session.apply(planId)
						: await session.resolve({ planId, request: action }),
				);
				if (action === "apply") await props.onApplied();
				return;
			}
			if (action === "download") {
				const { nodes, risks } = await session.download({
					plan,
					format: props.outputFormat,
				});
				if (risks) setPendingDownload({ nodes, risks });
				else props.write(nodes);
				return;
			}
			const input = file();
			if (!input) throw new FileSyncError("mismatch");
			const observation = scopeFileObservation({
				observation: await props.read(await input.text()),
				unwrap: unwrap(),
			});
			cache.setQueryData(queryKey, await session.verify({ plan, observation }));
		},
	}));
	function errorMessage(error: Error) {
		return error instanceof FileSyncError
			? t(fileSyncMessages[error.code])
			: error.message;
	}
	const run = (action: Parameters<typeof mutation.mutate>[0]) =>
		mutation.mutate(action).then(
			() => true,
			() => false,
		);
	return (
		<fieldset
			disabled={mutation.isPending || current.isPending}
			class="field-groups"
		>
			<Show when={current.error ?? mutation.error}>
				{(err) => <p role="alert">{errorMessage(err())}</p>}
			</Show>
			<Show when={settings().writing}>
				<BookmarkWritePolicyFields
					policy={settings().policy}
					outputFormat={props.outputFormat}
					disabled={settings().applied}
					onChange={setOverride}
				/>
			</Show>
			{/* A file or its pasted text: two ways to hand over the same thing. */}
			<div class="control-stack">
				<label class="block">
					<span class="field-label">
						{t(
							current.data?.status === "applied"
								? "transfer.newObservation"
								: "transfer.currentExport",
						)}
					</span>
					<input
						class="file-input w-full"
						type="file"
						accept={props.accept}
						onChange={(e) => {
							setFile(e.currentTarget.files?.[0] ?? null);
							setUnwrap(false);
							setPasted("");
						}}
					/>
				</label>
				<Show when={current.data?.status !== "applied"}>
					<textarea
						class="textarea w-full"
						aria-label={t("transfer.paste")}
						placeholder={t("transfer.paste")}
						rows={2}
						value={pasted()}
						onInput={(e) => {
							setPasted(e.currentTarget.value);
							setFile(null);
						}}
					/>
				</Show>
				<Show when={file() || pasted()}>
					<CheckboxField
						checked={unwrap()}
						label={t("transfer.unwrapRoot")}
						onChange={setUnwrap}
					/>
				</Show>
			</div>
			<Show when={settings().canAssignToolbar}>
				<Show
					when={inspection()}
					fallback={
						<button
							type="button"
							class="btn btn-sm btn-ghost justify-self-start"
							onClick={() => void run("inspectFolders")}
						>
							{t("transfer.inspectFolders")}
						</button>
					}
				>
					{(decoded) => (
						<Show
							when={
								!decoded().nodes.some((node) => node.folderRole === "toolbar")
							}
							fallback={<p role="status">{t("transfer.toolbarDetected")}</p>}
						>
							<Field label={t("transfer.toolbarFolder")} for="file-toolbar">
								<select
									id="file-toolbar"
									class="select w-full"
									value={decoded().toolbar?.toString() ?? ""}
									onChange={(event) => {
										const value = event.currentTarget.value;
										setInspected({
											...decoded(),
											toolbar: value === "" ? null : Number(value),
										});
									}}
								>
									<option value="">{t("transfer.unspecifiedToolbar")}</option>
									<For
										each={decoded().nodes.flatMap((node, index) =>
											node.nodeType === "folder" && !node.folderRole
												? [{ index, title: node.title }]
												: [],
										)}
										keyed={(entry) => entry.index}
									>
										{(entry) => (
											<option value={entry().index}>
												{entry().index + 1} ·{" "}
												{entry().title || t("syncPlan.untitled")}
											</option>
										)}
									</For>
								</select>
							</Field>
						</Show>
					)}
				</Show>
			</Show>
			<div class="control-stack">
				<Exclusions
					idPrefix="peer-tree"
					paths={excludePaths()}
					titles={excludeTitles()}
					onPathsChange={setExcludePaths}
					onTitlesChange={setExcludeTitles}
				/>
				<Show when={props.direction !== "bidirectional"}>
					<CheckboxField
						checked={replace()}
						label={t("transfer.replaceDestination")}
						onChange={setReplace}
					/>
				</Show>
			</div>
			<Show when={warnings().length}>
				<p role="status">{warnings().join(" · ")}</p>
			</Show>

			<button
				class="btn btn-sm justify-self-start"
				type="button"
				disabled={!settings().canPreview}
				onClick={() => void run("preview")}
			>
				{t("transfer.previewMerge")}
			</button>
			<Show when={current.data}>
				{(plan) => (
					<>
						<Show when={preview()}>
							{(previewPlan) => (
								<Show
									when={matchesPreview()}
									fallback={<p role="status">{t("transfer.previewAgain")}</p>}
								>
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
									<Show when={previewPlan().protectedFolders.length}>
										<p class="muted text-sm">
											{t("transfer.protectedNames", {
												names: previewPlan()
													.protectedFolders.map(
														(title) => title || t("syncPlan.untitled"),
													)
													.join(" · "),
											})}
										</p>
									</Show>
									<Show when={previewPlan().risks}>
										{(risks) => <WriteWarnings risks={risks()} />}
									</Show>
									<MergePreviewTree
										plan={previewPlan().plan}
										busy={mutation.isPending}
										onDecide={(item) => run({ itemResolutions: [item] })}
										onBulk={(kind) =>
											void run({
												bulkAction: { kind, conflictKindFilter: null },
											})
										}
										onClearResolutions={() =>
											void run({ clearResolutions: true })
										}
										onReset={(id) => void run({ resetItemIds: [id] })}
									/>
									<button
										type="button"
										class="btn btn-primary btn-sm justify-self-start"
										disabled={plan().status !== "ready"}
										onClick={() => void run("apply")}
									>
										{t("transfer.applyMerge")}
									</button>
								</Show>
							)}
						</Show>
						<Show when={plan().status === "applied"}>
							<Show when={settings().writing}>
								<p role="status">{t("transfer.outputReady")}</p>
							</Show>
							<div class="action-group">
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
							</div>
						</Show>
						<Show when={plan().status === "acked"}>
							<p role="status">{t("transfer.verified")}</p>
						</Show>
					</>
				)}
			</Show>
			<ConfirmDialog
				open={!!pendingDownload()}
				title={t("transfer.writeRiskTitle")}
				confirmLabel={t("transfer.downloadAnyway")}
				onCancel={() => setPendingDownload(null)}
				onConfirm={() => {
					const pending = pendingDownload();
					setPendingDownload(null);
					if (pending) props.write(pending.nodes);
				}}
			>
				<Show when={pendingDownload()}>
					{(pending) => <WriteWarnings risks={pending().risks} />}
				</Show>
			</ConfirmDialog>
		</fieldset>
	);
}
