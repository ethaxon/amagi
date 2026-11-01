import { useMutation, useQuery } from "@tanstack/solid-query";
import { useNavigate, useSearch } from "@tanstack/solid-router";
import { type } from "arktype";
import { createMemo, For, Show } from "solid-js";
import {
	AppCoreExternalImportFormat,
	apiSyncPeersQueryKey,
} from "../../../api-client";
import { useAppServices } from "../../../app";
import { bookmarkCodecsForWeb, DocumentFormat } from "../../../bookmarks/codec";
import { writeTargetForBrowser } from "../../../bookmarks/write-policy";
import { Field } from "../../../components/ui/field";
import { SegmentedControl } from "../../../components/ui/segmented-control";
import { type SimpleMessageKey, useI18n } from "../../../i18n";
import { SyncDirection } from "../../../sync";
import { PeerTemplate, peerFromTemplate } from "../../../sync-peer";
import { draftSchema, useDraft, useViewState } from "../../../view-session";
import { peerLabels } from "../-peer-labels";
import { PeerTreeTransfer } from "./-peer-tree-transfer";
import type { BookmarkTree } from "./-tree-model";

const newPeerSchema = draftSchema({
	template: type.enumerated(...Object.values(PeerTemplate)),
	name: "string",
});
const metadataSchema = draftSchema({
	name: "string",
	declaredBrowser: "string",
	profileLabel: "string",
	deviceLabel: "string",
	notes: "string",
});
const directionOptions = [
	{ value: SyncDirection.Push, label: "libraries.import" },
	{ value: SyncDirection.Pull, label: "libraries.export" },
] as const;

export const ImportFormat = {
	...DocumentFormat,
	...AppCoreExternalImportFormat,
} as const;

type ImportFormat = (typeof ImportFormat)[keyof typeof ImportFormat];

const importFormats: Record<
	ImportFormat,
	{
		label: SimpleMessageKey;
		hint: SimpleMessageKey;
		accept: string;
	}
> = {
	[ImportFormat.TreeJson]: {
		label: "transfer.treeJson",
		hint: "transfer.treeJsonHint",
		accept: bookmarkCodecsForWeb.tree_json.accept,
	},
	[ImportFormat.NetscapeHtml]: {
		label: "libraries.formatNetscapeHtml",
		hint: "libraries.netscapeHtmlHint",
		accept: bookmarkCodecsForWeb.netscape_html.accept,
	},
	[ImportFormat.RaindropCsv]: {
		label: "libraries.formatRaindropCsv",
		hint: "libraries.raindropCsvHint",
		accept: ".csv,text/csv",
	},
	[ImportFormat.RaindropJson]: {
		label: "libraries.formatRaindropJson",
		hint: "libraries.raindropJsonHint",
		accept: ".json,application/json",
	},
	[ImportFormat.PinboardJson]: {
		label: "libraries.formatPinboardJson",
		hint: "libraries.pinboardJsonHint",
		accept: ".json,application/json",
	},
	[ImportFormat.PocketJson]: {
		label: "libraries.formatPocketJson",
		hint: "libraries.pocketJsonHint",
		accept: ".json,application/json",
	},
};

const importFormatOrder = Object.values(ImportFormat);

interface FileTransferProps {
	libraryId: string;
	tree: BookmarkTree;
	onPlanApplied: () => Promise<void>;
}

/** Failures show beside what caused them, and stay until it is tried again. */
export function FileTransfer(props: FileTransferProps) {
	const { t } = useI18n();
	const newPeer = useDraft(() => ({
		key: "new-peer",
		schema: newPeerSchema,
		base: {
			template: PeerTemplate.Safari as PeerTemplate,
			name: PeerTemplate.Safari as string,
		},
	}));
	const search = useSearch({ from: "/_app/libraries/$libraryId/transfer" });
	const navigate = useNavigate({ from: "/libraries/$libraryId/transfer" });
	const update = (patch: Partial<ReturnType<typeof search>>) =>
		void navigate({
			replace: true,
			search: (current) => ({ ...current, ...patch }),
		});
	const direction = () => search().direction ?? SyncDirection.Push;
	const outputFormat = () =>
		search().outputFormat ?? DocumentFormat.NetscapeHtml;
	const selectedFormat = () =>
		search().inputFormat ?? ImportFormat.NetscapeHtml;
	const folderId = () => {
		const id = search().folderId;
		if (id === undefined) return props.tree.root?.id ?? "";
		const target = props.tree.get(id);
		return target?.nodeType === "folder" && !target.isDeleted ? id : "";
	};
	const services = useAppServices();
	const { presentation } = services.hostConfig;
	const selectedPeerId = () => search().peerId ?? "";
	const [template, setTemplate] = newPeer.field("template");
	const [name, setName] = newPeer.field("name");
	const peers = useQuery(() => {
		const client = services.apiClient();
		return {
			queryKey: apiSyncPeersQueryKey({
				apiBaseUrl: services.apiBaseUrl(),
				selectedAuthSource: services.selectedAuthSource(),
			}),
			enabled: client !== null,
			queryFn: async () => {
				if (!client) throw new Error("API client unavailable");
				return client.listSyncPeers();
			},
		};
	});
	const labels = createMemo(() => peerLabels(peers.data ?? []));
	const create = useMutation(() => ({
		mutationFn: async (input: ReturnType<typeof peerFromTemplate>) => {
			const client = services.apiClient();
			if (!client) throw new Error("API client unavailable");
			return client.createPeer(input);
		},
		onSuccess: async (peer) => {
			newPeer.reset();
			await peers.refetch();
			update({ peerId: peer.id });
		},
	}));

	const bind = useMutation(() => ({
		mutationFn: async (id: string) => {
			const host = services.localBookmarkSync;
			if (!host?.bindLocalPeer) throw new Error("Local bookmarks unavailable");
			await host.bindLocalPeer(id);
		},
		onSuccess: async () => {
			await peers.refetch();
		},
	}));

	return (
		<div class="form-stack">
			<Field label={t("sync.peer")} for="file-transfer-peer">
				<select
					id="file-transfer-peer"
					class="select w-full"
					value={selectedPeerId()}
					onChange={(e) => {
						update({
							peerId: e.currentTarget.value || undefined,
							direction: undefined,
						});
					}}
					disabled={create.isPending}
				>
					<option value="">{t("transfer.oneTimeFile")}</option>
					<For each={peers.data ?? []}>
						{(peer) => <option value={peer.id}>{labels().get(peer.id)}</option>}
					</For>
					<option value="new">{t("transfer.createPeer")}</option>
				</select>
			</Field>
			<Show when={peers.error}>
				{(error) => <p role="alert">{error().message}</p>}
			</Show>
			<Show keyed when={peers.data?.find((p) => p.id === selectedPeerId())}>
				{(peer) => {
					const metadataDraft = useDraft(() => ({
						key: ["peer-metadata", peer.id],
						schema: metadataSchema,
						base: {
							name: peer.displayName,
							declaredBrowser: peer.metadata.declaredBrowser ?? "",
							profileLabel: peer.metadata.profileLabel ?? "",
							deviceLabel: peer.metadata.deviceLabel ?? "",
							notes: peer.metadata.notes ?? "",
						},
					}));
					const [expanded, setExpanded] = useViewState(() => ({
						key: ["edit-peer", peer.id],
						initial: false,
						schema: type("boolean"),
					}));
					const edit = useMutation(() => ({
						mutationFn: async (options: {
							peerId: string;
							input: import("../../../api-client").PeerUpdate;
						}) => {
							const client = services.apiClient();
							if (!client) throw new Error("API client unavailable");
							await client.updatePeer(options);
						},
						onSuccess: async () => {
							metadataDraft.reset();
							await peers.refetch();
						},
					}));
					return (
						<>
							<Show
								when={
									services.localBookmarkSync?.bindLocalPeer && !peer.spokeId
								}
							>
								<button
									type="button"
									class="btn btn-sm"
									disabled={bind.isPending}
									onClick={() => void bind.mutate(peer.id).catch(() => {})}
								>
									{t("transfer.bindLocal")}
								</button>
								<Show when={bind.error}>
									{(error) => <p role="alert">{error().message}</p>}
								</Show>
							</Show>
							<details
								open={expanded()}
								onToggle={(event) => setExpanded(event.currentTarget.open)}
							>
								<summary>{t("transfer.editPeer")}</summary>
								<form
									class="control-stack"
									onSubmit={(event) => {
										event.preventDefault();
										const values = metadataDraft.values();
										const field = (key: keyof typeof values) =>
											values[key].trim() || null;
										const name = field("name");
										void edit
											.mutate({
												peerId: peer.id,
												input: {
													action: "setMetadata",
													...(name && name !== peer.displayName
														? { name }
														: {}),
													metadata: {
														declaredBrowser: field("declaredBrowser"),
														profileLabel: field("profileLabel"),
														deviceLabel: field("deviceLabel"),
														notes: field("notes"),
													},
												},
											})
											.catch(() => {});
									}}
								>
									<Field for="edit-peer-name" label={t("transfer.peerName")}>
										<input
											id="edit-peer-name"
											class="input w-full"
											name="name"
											value={metadataDraft.values().name}
											onInput={(event) =>
												metadataDraft.change({
													name: event.currentTarget.value,
												})
											}
											disabled={edit.isPending}
											maxlength={80}
											required
										/>
									</Field>
									<For
										each={
											[
												["declaredBrowser", "transfer.declaredBrowser"],
												["profileLabel", "transfer.profileLabel"],
												["deviceLabel", "transfer.deviceLabel"],
												["notes", "transfer.notes"],
											] as const
										}
									>
										{([key, label]) => (
											<Field for={`edit-peer-${key}`} label={t(label)}>
												<input
													class="input w-full"
													id={`edit-peer-${key}`}
													name={key}
													value={metadataDraft.values()[key]}
													onInput={(event) =>
														metadataDraft.change({
															[key]: event.currentTarget.value,
														})
													}
													disabled={edit.isPending}
													maxlength={key === "notes" ? 2048 : 80}
												/>
											</Field>
										)}
									</For>
									<button
										type="submit"
										class="btn btn-sm"
										disabled={edit.isPending}
									>
										{t("sync.save")}
									</button>
									<Show when={edit.error}>
										{(error) => <p role="alert">{error().message}</p>}
									</Show>
								</form>
							</details>
						</>
					);
				}}
			</Show>

			<Show when={selectedPeerId() === "new"}>
				<form
					class="control-stack"
					onSubmit={(event) => {
						event.preventDefault();
						const data = new FormData(event.currentTarget);
						void create
							.mutate(
								peerFromTemplate({
									template: template(),
									name: String(data.get("name") ?? ""),
								}),
							)
							.catch(() => {});
					}}
				>
					<Field for="peer-template" label={t("transfer.peerTemplate")}>
						<select
							class="select w-full"
							id="peer-template"
							value={template()}
							onChange={(e) => {
								const preset = Object.values(PeerTemplate).find(
									(value) => value === e.currentTarget.value,
								);
								if (preset) {
									setTemplate(preset);
									setName(preset === PeerTemplate.Custom ? "" : preset);
								}
							}}
						>
							<For each={Object.values(PeerTemplate)}>
								{(value) => (
									<option value={value}>
										{value === PeerTemplate.Custom
											? t("transfer.customTemplate")
											: value}
									</option>
								)}
							</For>
						</select>
					</Field>
					<Field for="peer-name" label={t("transfer.peerName")}>
						<input
							class="input w-full"
							id="peer-name"
							name="name"
							value={name()}
							maxlength={80}
							required
							onInput={(e) => setName(e.currentTarget.value)}
						/>
					</Field>
					<button
						class="btn btn-sm"
						type="submit"
						disabled={create.isPending || !name().trim()}
					>
						{t("transfer.createPeer")}
					</button>
					<Show when={create.error}>
						{(error) => <p role="alert">{error().message}</p>}
					</Show>
				</form>
			</Show>
			<Show
				when={
					selectedPeerId() &&
					selectedPeerId() !== "new" &&
					peers.isSuccess &&
					!peers.data?.some((peer) => peer.id === selectedPeerId())
				}
			>
				<p role="alert">{t("transfer.peerMissing")}</p>
			</Show>
			<Show
				keyed
				when={
					selectedPeerId()
						? peers.data?.find((p) => p.id === selectedPeerId())?.id
						: "file"
				}
			>
				{(peer) => (
					<>
						<SegmentedControl
							legend={t("common.direction")}
							name="peer-transfer-direction"
							onChange={(direction) => update({ direction })}
							options={[
								...directionOptions,
								{
									value: SyncDirection.Bidirectional,
									label: "transfer.roundTrip" as const,
								},
							].map((option) => ({
								...option,
								label: t(option.label),
							}))}
							value={direction()}
						/>
						<div class="grid items-start gap-3 @min-[22rem]/transfer:grid-cols-2">
							<Field
								for="transfer-format"
								label={t("libraries.format")}
								hint={t(importFormats[selectedFormat()].hint)}
							>
								<select
									id="transfer-format"
									class="select w-full"
									value={selectedFormat()}
									onChange={(event) => {
										const value = importFormatOrder.find(
											(f) => f === event.currentTarget.value,
										);
										if (value) update({ inputFormat: value });
									}}
								>
									<For each={importFormatOrder}>
										{(f) => (
											<option value={f}>{t(importFormats[f].label)}</option>
										)}
									</For>
								</select>
							</Field>
							<Field
								for="peer-output-format"
								label={t("transfer.outputFormat")}
							>
								<select
									id="peer-output-format"
									class="select w-full"
									value={outputFormat()}
									onChange={(e) => {
										const next = Object.values(DocumentFormat).find(
											(f) => f === e.currentTarget.value,
										);
										if (next) update({ outputFormat: next });
									}}
								>
									<For each={Object.values(DocumentFormat)}>
										{(f) => (
											<option value={f}>{t(importFormats[f].label)}</option>
										)}
									</For>
								</select>
							</Field>
						</div>
						<PeerTreeTransfer
							inputFormat={selectedFormat()}
							outputFormat={outputFormat()}
							peerId={peer === "file" ? null : peer}
							direction={direction()}
							accept={importFormats[selectedFormat()].accept}
							read={async (text) => {
								const format = selectedFormat();
								if (
									format === ImportFormat.TreeJson ||
									format === ImportFormat.NetscapeHtml
								)
									return {
										nodes: bookmarkCodecsForWeb[format].decode(text),
										warnings: [],
									};
								const client = services.apiClient();
								if (!client) throw new Error("API client unavailable");
								return client.decodeBookmarks({ format, content: text });
							}}
							suggestedTarget={writeTargetForBrowser(
								peers.data?.find((candidate) => candidate.id === peer)?.metadata
									.declaredBrowser,
							)}
							write={(nodes) => {
								const codec = bookmarkCodecsForWeb[outputFormat()];
								presentation.downloadText({
									filename: codec.filename,
									text: codec.encode(nodes),
									contentType: codec.contentType,
								});
							}}
							libraryId={props.libraryId}
							folderId={folderId()}
							onFolderChange={(folderId) => update({ folderId })}
							tree={props.tree}
							onApplied={props.onPlanApplied}
						/>
					</>
				)}
			</Show>
		</div>
	);
}
