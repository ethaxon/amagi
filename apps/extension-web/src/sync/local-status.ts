import {
	LocalSyncStatus,
	type LocalSyncStatusView,
} from "@ethaxon/amagi-app-core/sync";
import { type } from "arktype";

const statusSchema = type({
	status: type.enumerated(...Object.values(LocalSyncStatus)),
	"code?": "string",
	message: "string",
});

export function isLocalSyncStatus(
	value: unknown,
): value is LocalSyncStatusView {
	return statusSchema.allows(value);
}

export function syncResponseError(response: unknown, fallback: string): Error {
	if (!isLocalSyncStatus(response)) return new Error(fallback);
	return Object.assign(new Error(response.message), { code: response.code });
}

export const idleLocalSyncStatus: LocalSyncStatusView = {
	status: LocalSyncStatus.Idle,
	message: "local bookmark sync is idle",
};
