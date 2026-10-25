import { useMutation, useQuery } from "@tanstack/solid-query";
import { createMemo, createSignal, For, Show } from "solid-js";
import {
	AppCoreExternalImportFormat,
	apiSyncPeersQueryKey,
} from "../../../api-client";
import { useAppServices } from "../../../app";
import { Field } from "../../../components/ui/field";
import { SegmentedControl } from "../../../components/ui/segmented-control";
import { type SimpleMessageKey, useI18n } from "../../../i18n";
import { SyncDirection } from "../../../sync";
import { parseBookmarkTreeJson } from "../../../sync/bookmark-json";
import {
	parseNetscapeBookmarksForWeb,
	serializeNetscapeBookmarks,
} from "../../../sync/netscape-html";
import { PeerTemplate, peerFromTemplate } from "../../../sync-peer";
import { peerLabels } from "../-peer-labels";
import { PeerTreeTransfer } from "./-peer-tree-transfer";
import type { BookmarkTree } from "./-tree-model";

const directionOptions = [
	{ value: SyncDirection.Push, label: "libraries.import" },
	{ value: SyncDirection.Pull, label: "libraries.export" },
] as const;

const DocumentFormat = {
	NetscapeHtml: "netscape_html",
	TreeJson: "tree_json",
} as const;
type DocumentFormat = (typeof DocumentFormat)[keyof typeof DocumentFormat];
const ImportFormat = {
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
		accept: ".json,application/json",
	},
	[ImportFormat.NetscapeHtml]: {
		label: "libraries.formatNetscapeHtml",
		hint: "libraries.netscapeHtmlHint",
		accept: ".html,.htm,text/html",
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
	folderId: string;
	tree: BookmarkTree;
	onPlanApplied: () => Promise<void>;
}

/** Contents of the import and export dialog. Failures stay inside it, where a toast would be covered. */
export function FileTransfer(props: FileTransferProps) {
	const { t } = useI18n();
	const [direction, setDirection] = createSignal<SyncDirection>(
		SyncDirection.Push,
	);

	const [outputFormat, setOutputFormat] = createSignal<DocumentFormat>(
		DocumentFormat.NetscapeHtml,
	);
	const [selectedFormat, setSelectedFormat] = createSignal<ImportFormat>(
		ImportFormat.NetscapeHtml,
	);
	const services = useAppServices();
	const { presentation } = services.hostConfig;
	const [selectedPeerId, selectPeer] = createSignal("");
	const [template, setTemplate] = createSignal<PeerTemplate>(
		PeerTemplate.Safari,
	);
	const [name, setName] = createSignal<string>(PeerTemplate.Safari);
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
			await peers.refetch();
			selectPeer(peer.id);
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
			await peers.refetch();
		},
	}));

	return (
		<div class="space-y-4">
			<Field label={t("transfer.peer")} for="file-transfer-peer">
				<select
					id="file-transfer-peer"
					class="select w-full"
					value={selectedPeerId()}
					onChange={(e) => {
						selectPeer(e.currentTarget.value);
						setDirection(SyncDirection.Push);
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
				{(peer) => (
					<>
						<Show
							when={services.localBookmarkSync?.bindLocalPeer && !peer.spokeId}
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
						<details>
							<summary>{t("transfer.editPeer")}</summary>
							<form
								class="space-y-3"
								onSubmit={(event) => {
									event.preventDefault();
									const data = new FormData(event.currentTarget);
									const field = (key: string) =>
										String(data.get(key) ?? "").trim() || null;
									const name = field("name");
									void edit
										.mutate({
											peerId: peer.id,
											input: {
												action: "setMetadata",
												...(name && name !== peer.displayName ? { name } : {}),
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
										value={peer.displayName}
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
												value={peer.metadata[key] ?? ""}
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
				)}
			</Show>

			<Show when={selectedPeerId() === "new"}>
				<form
					class="space-y-3"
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
				keyed
				when={selectedPeerId() === "new" ? null : selectedPeerId() || "file"}
			>
				{(peer) => (
					<>
						<SegmentedControl
							legend={t("common.direction")}
							name="peer-transfer-direction"
							onChange={setDirection}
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
						<Field
							for="transfer-format"
							label={t("libraries.format")}
							hint={t(importFormats[selectedFormat()].hint)}
						>
							<select
								id="transfer-format"
								class="select"
								value={selectedFormat()}
								onChange={(event) => {
									const value = importFormatOrder.find(
										(f) => f === event.currentTarget.value,
									);
									if (value) setSelectedFormat(value);
								}}
							>
								<For each={importFormatOrder}>
									{(f) => (
										<option value={f}>{t(importFormats[f].label)}</option>
									)}
								</For>
							</select>
						</Field>
						<Field for="peer-output-format" label={t("transfer.outputFormat")}>
							<select
								id="peer-output-format"
								class="select"
								value={outputFormat()}
								onChange={(e) => {
									const next = Object.values(DocumentFormat).find(
										(f) => f === e.currentTarget.value,
									);
									if (next) setOutputFormat(next);
								}}
							>
								<For each={Object.values(DocumentFormat)}>
									{(f) => (
										<option value={f}>{t(importFormats[f].label)}</option>
									)}
								</For>
							</select>
						</Field>
						<PeerTreeTransfer
							peerId={peer === "file" ? null : peer}
							direction={direction()}
							accept={importFormats[selectedFormat()].accept}
							read={async (text) => {
								const format = selectedFormat();
								if (format === ImportFormat.TreeJson)
									return { nodes: parseBookmarkTreeJson(text), warnings: [] };
								if (format === ImportFormat.NetscapeHtml)
									return {
										nodes: parseNetscapeBookmarksForWeb(text),
										warnings: [],
									};
								const client = services.apiClient();
								if (!client) throw new Error("API client unavailable");
								return client.decodeBookmarks({ format, content: text });
							}}
							write={(nodes) =>
								presentation.downloadText(
									outputFormat() === DocumentFormat.TreeJson
										? {
												filename: "amagi-bookmarks.json",
												text: JSON.stringify(nodes, null, 2),
												contentType: "application/json",
											}
										: {
												filename: "amagi-bookmarks.html",
												text: serializeNetscapeBookmarks(nodes),
												contentType: "text/html;charset=utf-8",
											},
								)
							}
							libraryId={props.libraryId}
							folderId={props.folderId}
							tree={props.tree}
							onApplied={props.onPlanApplied}
						/>
					</>
				)}
			</Show>
		</div>
	);
}
