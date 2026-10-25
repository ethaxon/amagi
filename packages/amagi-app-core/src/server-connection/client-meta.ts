import type { HttpService } from "../http";
import { normalizeApiBaseUrl } from "./settings";

export const ClientOidcSourceType = {
	OidcTokenSet: "oidc-token-set",
} as const;
export type ClientOidcSourceType =
	(typeof ClientOidcSourceType)[keyof typeof ClientOidcSourceType];

export interface ClientOidcSourceMeta {
	source: string;
	displayName: string;
	type: ClientOidcSourceType;
	loginPath: string;
	configProjectionPath: string;
}

export interface ClientMeta {
	suggestedSpokeName?: string;
	service: string;
	defaultOidcSource: string | null;
	oidcSources: ClientOidcSourceMeta[];
}

export interface FetchClientMetaOptions {
	baseUrl: string;
	httpService: HttpService;
	signal?: AbortSignal;
}

export class ClientMetaFetchError extends Error {
	readonly status?: number;
	constructor(message: string, options?: { status?: number; cause?: unknown }) {
		super(message, { cause: options?.cause });
		this.name = "ClientMetaFetchError";
		this.status = options?.status;
	}
}

export async function fetchClientMeta(
	options: FetchClientMetaOptions,
): Promise<ClientMeta> {
	const base = normalizeApiBaseUrl(options.baseUrl);
	const url = new URL("api/v1/client/meta", base);
	let response: Response;
	try {
		response = await options.httpService.request({
			url: "api/v1/client/meta",
			apiBaseUrl: base,
			method: "GET",
			headers: { accept: "application/json" },
			signal: options.signal,
		});
	} catch (error) {
		throw new ClientMetaFetchError(
			`Unable to reach ${url.toString()}: network error`,
			{ cause: error },
		);
	}
	if (!response.ok) {
		throw new ClientMetaFetchError(
			`Unexpected response ${response.status} from ${url.toString()}`,
			{ status: response.status },
		);
	}
	const payload = (await response.json()) as ClientMeta;
	if (
		!payload ||
		typeof payload !== "object" ||
		!Array.isArray(payload.oidcSources)
	) {
		throw new ClientMetaFetchError(
			`Malformed client meta payload from ${url.toString()}`,
		);
	}
	return payload;
}
