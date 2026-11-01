import type { AppCoreApi } from "../api-client/contract";
import { DocumentFormat } from "../bookmarks/codec";
import { BookmarkRepresentation } from "../bookmarks/representation";
import {
	BookmarkReadback,
	compareBookmarkReadback,
} from "../bookmarks/representation/readback";
import {
	assessFileWrites,
	type BookmarkWritePolicy,
	bookmarkImportBehavior,
	writeRepresentation,
} from "../bookmarks/write-policy";
import { bookmarkWriteRisks } from "../bookmarks/write-policy/risks";
import { policyForFilePlan } from "./file-plan";
import {
	type BookmarkTransferNode,
	materializePeerTree,
	snapshotPeerTree,
} from "./peer-tree";
import type { SyncDirection, SyncSelection } from "./preset";
import {
	buildSyncPreviewRequest,
	buildSyncResolutionRequest,
	isPendingPreview,
} from "./preview";
import type { SyncMergePlanResponse, SyncResolvePlanRequest } from "./protocol";

export interface FileObservation {
	nodes: BookmarkTransferNode[];
	warnings: string[];
}

export class FileSyncError extends Error {
	readonly code:
		| "invalidWrapper"
		| "incompleteReplace"
		| "ambiguous"
		| "mismatch"
		| "previewAgain";
	constructor(code: FileSyncError["code"]) {
		super(code);
		this.code = code;
	}
}

export function scopeFileObservation(options: {
	observation: FileObservation;
	unwrap: boolean;
}): FileObservation {
	const { observation, unwrap } = options;
	if (!unwrap) return observation;
	const [root] = observation.nodes;
	if (observation.nodes.length !== 1 || root.nodeType !== "folder")
		throw new FileSyncError("invalidWrapper");
	return { ...observation, nodes: root.children };
}

interface FileSyncScope {
	client: Pick<
		AppCoreApi,
		"syncPlans" | "createPeer" | "listSyncPreviews" | "listLibraries"
	>;
	peerId: string | null;
	libraryId: string;
	folderId: string;
}

/** Bound to one authenticated client, peer choice and library folder. */
export class FileBookmarkSync {
	readonly anchorId: string;
	private readonly scope: FileSyncScope;
	private transientPeer: string | null = null;
	constructor(scope: FileSyncScope) {
		this.scope = scope;
		this.anchorId = `scope:${scope.libraryId}:${scope.folderId}`;
	}

	async readBindingPlan() {
		const { client, peerId, libraryId } = this.scope;
		if (!peerId) return null;
		const { bindings } = await client.syncPlans.listSyncBindings({
			peerId,
			libraryId,
		});
		const binding = bindings.find(
			(b) =>
				b.enabled &&
				b.peerId === peerId &&
				b.libraryId === libraryId &&
				b.remoteSubtreeRootId === this.scope.folderId &&
				b.localAnchorExternalId === this.anchorId,
		);
		if (!binding) return null;
		const [latest] = await client.listSyncPreviews({
			bindingId: binding.id,
			limit: 1,
		});
		if (!latest) return null;
		const plan = await client.syncPlans.getSyncPlan({ planId: latest.id });
		if (
			plan.planId !== latest.id ||
			plan.libraryId !== libraryId ||
			plan.bindingId !== binding.id
		)
			return null;
		if (plan.status === "applied" || plan.status === "acked") return plan;
		const library = (await client.listLibraries()).find(
			(l) => l.kind === "normal" && l.id === libraryId,
		);
		return library && isPendingPreview(plan, library.currentRevisionClock)
			? plan
			: null;
	}

	async preview(options: {
		input: FileObservation;
		toolbarIndex: number | null;
		filename?: string;
		transientLabel: string;
		direction: SyncDirection;
		selection: SyncSelection;
		policy: BookmarkWritePolicy;
		previous?: SyncMergePlanResponse | null;
	}) {
		const { client, peerId, libraryId, folderId } = this.scope;
		const {
			direction,
			selection,
			previous,
			policy: chosen,
			toolbarIndex,
		} = options;
		const { warnings } = options.input;
		if (warnings.length && selection.replaceDestination)
			throw new FileSyncError("incompleteReplace");
		let nodes = options.input.nodes;
		if (toolbarIndex !== null) {
			const folder = nodes[toolbarIndex];
			if (
				folder?.nodeType !== "folder" ||
				folder.folderRole ||
				nodes.some((node) => node.folderRole === "toolbar")
			)
				throw new FileSyncError("previewAgain");
			nodes = nodes.with(toolbarIndex, { ...folder, folderRole: "toolbar" });
		}
		const api = client.syncPlans;
		const localAnchorExternalId = this.anchorId;
		const saved = policyForFilePlan(previous);
		const savedTarget = writeRepresentation(saved);
		if (
			peerId &&
			previous?.status === "acked" &&
			previous.writePolicy?.target === chosen.target &&
			writeRepresentation(chosen) === savedTarget &&
			savedTarget !== BookmarkRepresentation.Lossless &&
			!warnings.length &&
			nodes.length
		) {
			const expected = materializePeerTree(
				await api.getPeerTree({ planId: previous.planId }),
				saved.folderRoles,
			);
			// File IDs expire on every read. Only a complete, unambiguous re-export can reuse the prior URLs.
			const readback = compareBookmarkReadback({
				expected,
				observed: nodes,
				target: savedTarget,
			});
			if (readback.status === BookmarkReadback.Projected)
				nodes = [...readback.nodes];
		}

		let selectedPeer = peerId ?? this.transientPeer;
		if (!selectedPeer) {
			const name = options.filename
				? `${options.transientLabel} · ${options.filename}`
				: options.transientLabel;
			selectedPeer = (
				await client.createPeer({
					transient: true,
					name: Array.from(name).slice(0, 80).join(""),
					metadata: {},
				})
			).id;
			this.transientPeer = selectedPeer;
		}
		const binding = await api.upsertSyncBinding({
			peerId: selectedPeer,
			libraryId,
			remoteSubtreeRootId: folderId,
			localAnchorExternalId,
			localAnchorTitle: options.filename ?? "Bookmarks",
		});
		const { folderRoles, ...observation } = snapshotPeerTree({
			nodes,
			anchorId: localAnchorExternalId,
			observationId: Temporal.Now.instant().toString(),
		});
		const writePolicy = { ...chosen, folderRoles };
		const plan = await api.previewSyncPlan(
			buildSyncPreviewRequest({
				binding,
				peerId: selectedPeer,
				observationScopedIds: true,
				directionOverride: direction,
				writePolicy,
				...observation,
				selection: assessFileWrites({
					policy: writePolicy,
					direction,
					anchorId: localAnchorExternalId,
					nodes: observation.localNodes,
					selection,
				}),
			}),
		);
		this.transientPeer = null;
		return plan;
	}

	resolve(options: {
		planId: string;
		request: Partial<SyncResolvePlanRequest>;
	}) {
		return this.scope.client.syncPlans.resolveSyncPlan({
			planId: options.planId,
			request: buildSyncResolutionRequest(options.request),
		});
	}

	async apply(planId: string) {
		const api = this.scope.client.syncPlans;
		await api.applySyncPlan({ planId, request: { confirm: true } });
		return api.getSyncPlan({ planId });
	}

	private async output(plan: SyncMergePlanResponse) {
		const output = await this.scope.client.syncPlans.getPeerTree({
			planId: plan.planId,
		});
		const policy = policyForFilePlan(plan);
		return {
			output,
			policy,
			nodes: materializePeerTree(output, policy.folderRoles),
		};
	}

	async download(options: {
		plan: SyncMergePlanResponse;
		format: DocumentFormat;
	}) {
		const { output, nodes, policy } = await this.output(options.plan);
		const risks =
			options.format === DocumentFormat.NetscapeHtml
				? bookmarkWriteRisks({
						target: bookmarkImportBehavior(policy.target).representation,
						nodes: output.nodes,
					})
				: null;
		return { nodes, risks };
	}

	async verify(options: {
		plan: SyncMergePlanResponse;
		observation: FileObservation;
	}) {
		const { plan, observation } = options;
		if (observation.warnings.length) throw new FileSyncError("mismatch");
		const { output, nodes, policy } = await this.output(plan);
		const result = compareBookmarkReadback({
			expected: nodes,
			observed: observation.nodes,
			target: writeRepresentation(policy),
		});
		if (result.status === BookmarkReadback.Ambiguous)
			throw new FileSyncError("ambiguous");
		if (result.status === BookmarkReadback.Mismatch)
			throw new FileSyncError("mismatch");
		const api = this.scope.client.syncPlans;
		const { planId } = plan;
		await api.ackSyncPlan({
			planId,
			request: {
				appliedClock: output.appliedClock,
				finalLocalNodes: output.nodes,
				localCreatedMappings: output.createdMappings,
			},
		});

		return api.getSyncPlan({ planId });
	}
}
