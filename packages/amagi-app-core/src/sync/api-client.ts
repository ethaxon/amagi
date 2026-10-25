import { tryParseJson } from "../http/json";
import type { HttpService } from "../http/service";
import { normalizeApiBaseUrl } from "../server-connection/settings";
import { redactSensitiveText, SyncApiError, SyncClientError } from "./errors";
import type {
	AmagiSyncApi,
	DeleteSyncBindingResponse,
	ListSyncBindingsRequest,
	RebuildMappingsRequest,
	RebuildMappingsResponse,
	RegisterPeerRequest,
	RegisterPeerResponse,
	SyncAckPlanRequest,
	SyncAckPlanResponse,
	SyncApplyPlanRequest,
	SyncApplyResponse,
	SyncBindingsResponse,
	SyncMergePlanResponse,
	SyncPeerBindingView,
	SyncPreviewCounts,
	SyncPreviewRequest,
	SyncResolvePlanRequest,
	SyncSessionStartRequest,
	SyncSessionStartResponse,
	UpsertSyncBindingRequest,
} from "./protocol";

export interface AmagiSyncApiClientOptions {
	loadInstallation?: () => Promise<
		import("../installation").ClientInstallation
	>;
	baseUrl: string;
	bearerToken?: string;
	oidcSource?: string | null;
	httpService: HttpService;
}

interface ApiErrorBody {
	code?: unknown;
	message?: unknown;
	source?: unknown;
}

export class AmagiSyncApiClient implements AmagiSyncApi {
	private readonly loadInstallation?: AmagiSyncApiClientOptions["loadInstallation"];
	private readonly baseUrl: string;
	private readonly bearerToken: string;
	private readonly oidcSource: string | null;
	private readonly httpService: HttpService;

	public constructor(options: AmagiSyncApiClientOptions) {
		this.loadInstallation = options.loadInstallation;
		this.baseUrl = normalizeApiBaseUrl(options.baseUrl);
		if (!this.baseUrl) {
			throw new SyncClientError("baseUrl is required for sync API client");
		}
		this.bearerToken = options.bearerToken?.trim() ?? "";
		this.oidcSource = options.oidcSource?.trim() || null;
		this.httpService = options.httpService;
		if (options.bearerToken !== undefined && !this.bearerToken) {
			throw new SyncClientError(
				"bearer token is required for sync API requests",
			);
		}
	}

	public registerPeer(
		request: RegisterPeerRequest,
	): Promise<RegisterPeerResponse> {
		return this.request("/api/v1/sync/peers/register", {
			method: "POST",
			body: JSON.stringify(request),
		});
	}

	public startSession(
		request: SyncSessionStartRequest,
	): Promise<SyncSessionStartResponse> {
		return this.request("/api/v1/sync/session/start", {
			method: "POST",
			body: JSON.stringify(request),
		});
	}

	public rebuildMappings(
		request: RebuildMappingsRequest,
	): Promise<RebuildMappingsResponse> {
		return this.request("/api/v1/sync/mappings/rebuild", {
			method: "POST",
			body: JSON.stringify(request),
		});
	}

	public listSyncBindings(
		request: ListSyncBindingsRequest,
	): Promise<SyncBindingsResponse> {
		const query = new URLSearchParams();
		query.set("peerId", request.peerId);
		if (request.libraryId) {
			query.set("libraryId", request.libraryId);
		}
		return this.request(`/api/v1/sync/bindings?${query.toString()}`, {
			method: "GET",
		});
	}

	public upsertSyncBinding(
		request: UpsertSyncBindingRequest,
	): Promise<SyncPeerBindingView> {
		return this.request("/api/v1/sync/bindings", {
			method: "PUT",
			body: JSON.stringify(request),
		});
	}

	public deleteSyncBinding(options: {
		bindingId: string;
	}): Promise<DeleteSyncBindingResponse> {
		return this.request(
			`/api/v1/sync/bindings/${encodeURIComponent(options.bindingId)}`,
			{ method: "DELETE" },
		);
	}

	public previewSummary({
		request,
		prepareIfReady,
	}: {
		request: SyncPreviewRequest;
		prepareIfReady: boolean;
	}): Promise<SyncPreviewCounts> {
		const path = prepareIfReady ? "/summary?prepareIfReady=true" : "/summary";
		return this.preview(path, request);
	}

	public previewSyncPlan(
		request: SyncPreviewRequest,
	): Promise<SyncMergePlanResponse> {
		return this.preview("", request);
	}

	private async preview<Result>(
		suffix: string,
		request: SyncPreviewRequest,
	): Promise<Result> {
		return this.request(`/api/v1/sync/preview${suffix}`, {
			method: "POST",
			body: JSON.stringify({
				...request,
				actor: await this.loadInstallation?.(),
			}),
		});
	}

	public getSyncPlan(options: {
		planId: string;
	}): Promise<SyncMergePlanResponse> {
		return this.request(
			`/api/v1/sync/plans/${encodeURIComponent(options.planId)}`,
			{ method: "GET" },
		);
	}

	public resolveSyncPlan(options: {
		planId: string;
		request: SyncResolvePlanRequest;
	}): Promise<SyncMergePlanResponse> {
		return this.postToPlan(options.planId, "resolve", options.request);
	}

	public applySyncPlan(options: {
		planId: string;
		request: SyncApplyPlanRequest;
	}): Promise<SyncApplyResponse> {
		return this.postToPlan(options.planId, "apply", options.request);
	}

	public getPeerTree({ planId }: { planId: string }) {
		return this.request<import("./protocol").PeerTreeOutput>(
			`/api/v1/sync/plans/${encodeURIComponent(planId)}/peer-tree`,
			{ method: "GET" },
		);
	}

	public ackSyncPlan(options: {
		planId: string;
		request: SyncAckPlanRequest;
	}): Promise<SyncAckPlanResponse> {
		return this.postToPlan(options.planId, "ack", options.request);
	}

	private postToPlan<T>(
		planId: string,
		step: "resolve" | "apply" | "ack",
		body: unknown,
	): Promise<T> {
		return this.request(
			`/api/v1/sync/plans/${encodeURIComponent(planId)}/${step}`,
			{ method: "POST", body: JSON.stringify(body) },
		);
	}

	private async request<T>(path: string, init: RequestInit): Promise<T> {
		const response = await this.httpService.request({
			url: path,
			apiBaseUrl: this.baseUrl,
			...init,
			headers: {
				accept: "application/json",
				...(this.bearerToken && {
					authorization: `Bearer ${this.bearerToken}`,
				}),
				...(init.method === "GET"
					? {}
					: { "content-type": "application/json" }),
				...(this.oidcSource ? { "x-amagi-oidc-source": this.oidcSource } : {}),
				...(init.headers ?? {}),
			},
		});

		const text = await response.text();
		const parsed = text ? tryParseJson(text) : null;
		if (!response.ok) {
			const errorBody = isApiErrorBody(parsed) ? parsed : null;
			throw new SyncApiError({
				code:
					typeof errorBody?.code === "string" ? errorBody.code : "http_error",
				message:
					typeof errorBody?.message === "string"
						? errorBody.message
						: redactSensitiveText(
								text || `${response.status} ${response.statusText}`,
							),
				status: response.status,
				source: typeof errorBody?.source === "string" ? errorBody.source : null,
			});
		}

		if (parsed === null) {
			throw new SyncClientError(`sync API returned an empty body for ${path}`);
		}

		return parsed as T;
	}
}

function isApiErrorBody(value: unknown): value is ApiErrorBody {
	return typeof value === "object" && value !== null;
}
