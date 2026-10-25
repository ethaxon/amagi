import type { LocalCreatedMapping } from "./protocol";

const BEARER_PATTERN = /Bearer\s+[A-Za-z0-9._~+/=-]+/giu;

export class SyncApiError extends Error {
	public readonly code: string;
	public readonly status: number;
	public readonly source: string | null;

	public constructor(options: {
		code: string;
		message: string;
		status: number;
		source?: string | null;
	}) {
		super(redactSensitiveText(options.message));
		this.name = "SyncApiError";
		this.code = options.code;
		this.status = options.status;
		this.source = options.source ?? null;
	}
}

export class SyncClientError extends Error {
	public constructor(message: string) {
		super(redactSensitiveText(message));
		this.name = "SyncClientError";
	}
}

export const SyncErrorCode = {
	NoIncludedLibrary: "no_included_library",
	LocalAnchorNotFound: "local_anchor_not_found",
	LocalTreeChanged: "local_tree_changed",
	LocalApplyIncomplete: "local_apply_incomplete",
	InvalidLocalPlan: "invalid_local_plan",
} as const;

export type SyncErrorCode = (typeof SyncErrorCode)[keyof typeof SyncErrorCode];

export class SyncDomainError extends SyncClientError {
	public readonly code: SyncErrorCode;

	public constructor(options: { code: SyncErrorCode; message: string }) {
		super(options.message);
		this.name = "SyncDomainError";
		this.code = options.code;
	}
}

/** Carries what was created before the failure, so a retry does not repeat it. */
export class LocalApplyError extends SyncDomainError {
	public readonly localCreatedMappings: LocalCreatedMapping[];

	public constructor(options: {
		message: string;
		localCreatedMappings: LocalCreatedMapping[];
	}) {
		super({
			code: SyncErrorCode.LocalApplyIncomplete,
			message: options.message,
		});
		this.name = "LocalApplyError";
		this.localCreatedMappings = options.localCreatedMappings;
	}
}

export function redactSensitiveText(value: string): string {
	return value.replace(BEARER_PATTERN, "Bearer [redacted]");
}
