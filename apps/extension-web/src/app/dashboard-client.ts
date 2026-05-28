import type {
	AppCoreCreateLibraryInput,
	AppCoreCreateNodeInput,
	AppCoreCreateSyncProfileInput,
	AppCoreCreateSyncProfileRuleInput,
	AppCoreCreateSyncProfileTargetInput,
	AppCoreDashboardClientFactory,
	AppCoreMoveNodeInput,
	AppCoreUpdateNodeInput,
	AppCoreUpdateSyncProfileInput,
	AppCoreUpdateSyncProfileRuleInput,
	HttpService,
} from "@ethaxon/amagi-app-core";

interface DashboardRequestOptions {
	apiBaseUrl: string;
	httpService: HttpService;
	selectedAuthSource: string;
}

export function createExtensionDashboardClientFactory(
	httpService: HttpService,
): AppCoreDashboardClientFactory {
	return (options: Parameters<AppCoreDashboardClientFactory>[0]) => {
		const { apiBaseUrl, authorizationHeader, selectedAuthSource } = options;
		if (!selectedAuthSource || !authorizationHeader) {
			return null;
		}

		const requestOptions: DashboardRequestOptions = {
			apiBaseUrl,
			httpService,
			selectedAuthSource,
		};

		return {
			listLibraries() {
				return requestDashboard(requestOptions, "/api/v1/dashboard/libraries", {
					method: "GET",
				});
			},
			listSyncProfiles() {
				return requestDashboard(
					requestOptions,
					"/api/v1/dashboard/sync-profiles",
					{ method: "GET" },
				);
			},
			createLibrary(input: AppCoreCreateLibraryInput) {
				return requestDashboard(requestOptions, "/api/v1/dashboard/libraries", {
					method: "POST",
					body: JSON.stringify(input),
				});
			},
			createSyncProfile(input: AppCoreCreateSyncProfileInput) {
				return requestDashboard(
					requestOptions,
					"/api/v1/dashboard/sync-profiles",
					{
						method: "POST",
						body: JSON.stringify(input),
					},
				);
			},
			getLibraryTree(libraryId: string) {
				return requestDashboard(
					requestOptions,
					`/api/v1/dashboard/libraries/${libraryId}/tree`,
					{ method: "GET" },
				);
			},
			updateSyncProfile(options: {
				profileId: string;
				input: AppCoreUpdateSyncProfileInput;
			}) {
				return requestDashboard(
					requestOptions,
					`/api/v1/dashboard/sync-profiles/${options.profileId}`,
					{
						method: "PATCH",
						body: JSON.stringify(options.input),
					},
				);
			},
			createNode(options: {
				libraryId: string;
				input: AppCoreCreateNodeInput;
			}) {
				return requestDashboard(
					requestOptions,
					`/api/v1/dashboard/libraries/${options.libraryId}/nodes`,
					{
						method: "POST",
						body: JSON.stringify(options.input),
					},
				);
			},
			createSyncProfileTarget(options: {
				profileId: string;
				input: AppCoreCreateSyncProfileTargetInput;
			}) {
				return requestDashboard(
					requestOptions,
					`/api/v1/dashboard/sync-profiles/${options.profileId}/targets`,
					{
						method: "POST",
						body: JSON.stringify(options.input),
					},
				);
			},
			deleteSyncProfileTarget(options: {
				profileId: string;
				targetId: string;
			}) {
				return requestDashboard(
					requestOptions,
					`/api/v1/dashboard/sync-profiles/${options.profileId}/targets/${options.targetId}`,
					{ method: "DELETE" },
				);
			},
			createSyncProfileRule(options: {
				profileId: string;
				input: AppCoreCreateSyncProfileRuleInput;
			}) {
				return requestDashboard(
					requestOptions,
					`/api/v1/dashboard/sync-profiles/${options.profileId}/rules`,
					{
						method: "POST",
						body: JSON.stringify({
							...options.input,
							options: options.input.options ?? {},
						}),
					},
				);
			},
			updateSyncProfileRule(options: {
				profileId: string;
				ruleId: string;
				input: AppCoreUpdateSyncProfileRuleInput;
			}) {
				return requestDashboard(
					requestOptions,
					`/api/v1/dashboard/sync-profiles/${options.profileId}/rules/${options.ruleId}`,
					{
						method: "PATCH",
						body: JSON.stringify(options.input),
					},
				);
			},
			deleteSyncProfileRule(options: { profileId: string; ruleId: string }) {
				return requestDashboard(
					requestOptions,
					`/api/v1/dashboard/sync-profiles/${options.profileId}/rules/${options.ruleId}`,
					{ method: "DELETE" },
				);
			},
			updateNode(options: { nodeId: string; input: AppCoreUpdateNodeInput }) {
				return requestDashboard(
					requestOptions,
					`/api/v1/dashboard/nodes/${options.nodeId}`,
					{
						method: "PATCH",
						body: JSON.stringify(options.input),
					},
				);
			},
			moveNode(options: { nodeId: string; input: AppCoreMoveNodeInput }) {
				return requestDashboard(
					requestOptions,
					`/api/v1/dashboard/nodes/${options.nodeId}/move`,
					{
						method: "POST",
						body: JSON.stringify(options.input),
					},
				);
			},
			deleteNode(options: { nodeId: string; input?: { recursive?: boolean } }) {
				return requestDashboard(
					requestOptions,
					`/api/v1/dashboard/nodes/${options.nodeId}/delete`,
					{
						method: "POST",
						body: JSON.stringify(options.input ?? {}),
					},
				);
			},
			restoreNode(nodeId: string) {
				return requestDashboard(
					requestOptions,
					`/api/v1/dashboard/nodes/${nodeId}/restore`,
					{
						method: "POST",
						body: JSON.stringify({}),
					},
				);
			},
		};
	};
}

async function requestDashboard<T>(
	options: DashboardRequestOptions,
	path: string,
	init: RequestInit = { method: "GET" },
): Promise<T> {
	const method = init.method ?? "GET";
	const response = await options.httpService.request({
		url: path,
		apiBaseUrl: options.apiBaseUrl,
		...init,
		headers: {
			accept: "application/json",
			"x-amagi-oidc-source": options.selectedAuthSource,
			...(method === "GET" ? {} : { "content-type": "application/json" }),
			...(init.headers ?? {}),
		},
	});

	const text = await response.text();
	if (!response.ok) {
		const parsed = text ? tryParseJson(text) : null;
		if (isDashboardErrorPayload(parsed)) {
			throw Object.assign(new Error(parsed.message), {
				code: parsed.code,
				source: parsed.source,
			});
		}
		throw new Error(text || `${response.status} ${response.statusText}`);
	}

	return JSON.parse(text) as T;
}

function tryParseJson(value: string): unknown | null {
	try {
		return JSON.parse(value) as unknown;
	} catch {
		return null;
	}
}

function isDashboardErrorPayload(
	value: unknown,
): value is { code: string; message: string; source: string | null } {
	return (
		typeof value === "object" &&
		value !== null &&
		"code" in value &&
		typeof value.code === "string" &&
		"message" in value &&
		typeof value.message === "string" &&
		"source" in value &&
		(typeof value.source === "string" || value.source === null)
	);
}
