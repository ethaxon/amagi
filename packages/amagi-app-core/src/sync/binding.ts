import type {
	AmagiSyncApi,
	DeleteSyncBindingResponse,
	SyncPeerBindingView,
	UpsertSyncBindingRequest,
} from "./protocol";
import { type OpenSyncSessionOptions, withSyncSession } from "./session";
import { type SyncStorage, savePendingPlan } from "./storage";

export type SyncBindingInput = Omit<UpsertSyncBindingRequest, "peerId">;

export async function listSyncBindings(
	options: OpenSyncSessionOptions & {
		api: Pick<AmagiSyncApi, "listSyncBindings">;
		libraryId?: string | null;
	},
): Promise<SyncPeerBindingView[]> {
	return withSyncSession(options, async ({ peerId }) => {
		const response = await options.api.listSyncBindings({
			peerId,
			libraryId: options.libraryId,
		});
		return response.bindings;
	});
}

export async function upsertSyncBinding(
	options: OpenSyncSessionOptions & {
		api: Pick<AmagiSyncApi, "upsertSyncBinding">;
		binding: SyncBindingInput;
	},
): Promise<SyncPeerBindingView> {
	return withSyncSession(options, ({ peerId }) =>
		options.api.upsertSyncBinding({
			...options.binding,
			peerId,
		}),
	);
}

export async function deleteSyncBinding(options: {
	api: Pick<AmagiSyncApi, "deleteSyncBinding">;
	storage: SyncStorage;
	bindingId: string;
}): Promise<DeleteSyncBindingResponse> {
	const response = await options.api.deleteSyncBinding({
		bindingId: options.bindingId,
	});
	await savePendingPlan(options.storage, options.bindingId, null);
	return response;
}
