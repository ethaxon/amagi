import type { StandardSchemaV1 } from "@standard-schema/spec";
import { type } from "arktype";
import * as Brand from "effect/Brand";
import { isEqual } from "es-toolkit/predicate";
import { map, type Observable } from "rxjs";
import type { AppCoreApi, AppCoreBatchCreateNodesInput } from "../api-client";
import type { CryptoService } from "../crypto";
import type { StorageService } from "../storage/service";
import type { ViewResource } from "../view-session/resource";
import type { ViewSessionService } from "../view-session/service";
import {
	type CaptureDraft,
	type CaptureInput,
	captureDraftSchema,
	draftFromShare,
	prepareBookmark,
} from "./draft";

/** A page someone may want to save; always an `http(s):` address. */
export interface AppCoreCapturedPage {
	url: string;
	title: string;
}

/** What a host that lives inside a browser can offer for saving. */
export interface AppCoreTabCaptureClient {
	/** `null` when the active tab is not a web page. */
	getActiveTab(): Promise<AppCoreCapturedPage | null>;
	/** The web pages open in this window, in tab order. */
	listWindowTabs(): Promise<AppCoreCapturedPage[]>;
}

export const APP_CORE_CAPTURE_TARGET_STORAGE_KEY = "amagi.capture.target";

const captureTargetSchema = type({ libraryId: "string", folderId: "string" });

export type CaptureTarget = typeof captureTargetSchema.infer;

export type SaveTarget = CaptureTarget & {
	client: Pick<AppCoreApi, "createNode">;
};

export type CaptureTaskId = string & Brand.Brand<"CaptureTaskId">;
const taskIdSchema = type("string.uuid").pipe(Brand.nominal<CaptureTaskId>());
export interface CaptureTask {
	id: CaptureTaskId;
	revision: number;
	draft: CaptureDraft;
}
const captureTaskSchema: StandardSchemaV1<unknown, CaptureTask> = type({
	id: taskIdSchema,
	revision: "number.integer >= 0",
	draft: captureDraftSchema,
});

export class CaptureService {
	private readonly activeTask: ViewResource<CaptureTask>;
	readonly activeTask$: Observable<CaptureTask | null>;

	constructor(
		private readonly deps: {
			storageService: StorageService;
			viewSession: ViewSessionService;
			crypto: Pick<CryptoService, "randomUuid">;
		},
	) {
		this.activeTask = deps.viewSession.resource({
			owner: { kind: "session" },
			key: "capture.activeTask",
			schema: captureTaskSchema,
		});
		this.activeTask$ = this.activeTask.value$.pipe(map((task) => task ?? null));
	}

	begin(input: CaptureInput): CaptureTaskId {
		const id = taskIdSchema.assert(this.deps.crypto.randomUuid());
		this.activeTask.set({ id, revision: 0, draft: draftFromShare(input) });
		return id;
	}

	update({
		id,
		changes,
	}: {
		id: CaptureTaskId;
		changes:
			| Partial<CaptureDraft>
			| ((draft: CaptureDraft) => Partial<CaptureDraft>);
	}) {
		const task = this.activeTask.value;
		if (task?.id !== id) return;
		const patch = typeof changes === "function" ? changes(task.draft) : changes;
		const draft = { ...task.draft, ...patch };
		if (!isEqual(task.draft, draft)) {
			this.activeTask.set({ id, revision: task.revision + 1, draft });
		}
	}

	discard({ id }: { id: CaptureTaskId }) {
		if (this.activeTask.value?.id === id) this.activeTask.clear();
	}

	async save({ id, target }: { id: CaptureTaskId; target: SaveTarget }) {
		const task = this.activeTask.value;
		if (task?.id !== id) throw new Error("Capture task is no longer active");
		const result = await this.saveBookmark({ ...target, draft: task.draft });
		const current = this.activeTask.value;
		if (
			result.valid &&
			current?.id === id &&
			current.revision === task.revision
		) {
			this.discard({ id });
		}
		return result;
	}

	/** Best effort: without a memory there is still a default. */
	async loadTarget(): Promise<CaptureTarget | null> {
		try {
			const stored = captureTargetSchema(
				await this.deps.storageService.local.getJson(
					APP_CORE_CAPTURE_TARGET_STORAGE_KEY,
				),
			);
			return stored instanceof type.errors ? null : stored;
		} catch {
			return null;
		}
	}

	async lookupDuplicates({ client, url }: { client: AppCoreApi; url: string }) {
		const result = await client.lookupNodesByUrl({ url });
		return {
			...result,
			matches: result.matches.filter(
				({ libraryKind, node }) => libraryKind === "normal" && !node.isDeleted,
			),
		};
	}

	async saveBookmark({
		client,
		libraryId,
		folderId,
		draft,
	}: SaveTarget & { draft: CaptureDraft }) {
		const prepared = prepareBookmark({ draft, parentId: folderId });
		if (!prepared.valid) return prepared;
		const node = await client.createNode({ libraryId, input: prepared.input });
		void this.remember({ libraryId, folderId });
		return { valid: true, node } as const;
	}

	async saveTabs({
		client,
		libraryId,
		input,
	}: {
		client: AppCoreApi;
		libraryId: string;
		input: AppCoreBatchCreateNodesInput;
	}) {
		const saved = await client.batchCreateNodes({ libraryId, input });
		void this.remember({ libraryId, folderId: input.parentId });
		return saved;
	}

	private async remember(target: CaptureTarget): Promise<void> {
		try {
			await this.deps.storageService.local.setJson(
				APP_CORE_CAPTURE_TARGET_STORAGE_KEY,
				target,
			);
		} catch {
			// What was saved is saved; only the next default is lost.
		}
	}
}
