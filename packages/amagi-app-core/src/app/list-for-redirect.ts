import type { QueryClient } from "@tanstack/solid-query";
import { firstValueFrom } from "rxjs";
import type { ListConnection } from "../api-client";
import type { AppServices } from "./layers";

/**
 * The list that an address naming no item picks from, before the router commits
 * to a page: the address on the way is then never one that was visited. Shares
 * the cache with the pages. `null` when it cannot be read, which the page at
 * that address reports and retries.
 */
export async function listForRedirect<T>(options: {
	context: { services: AppServices; queryClient: QueryClient };
	query: (connection: ListConnection) => {
		queryKey: readonly unknown[];
		queryFn: () => Promise<T[]>;
	};
}): Promise<T[] | null> {
	const { services, queryClient } = options.context;
	const { apiBaseUrl, selectedAuthSource } =
		await services.settings.whenSettingsReady();
	const authorization = await firstValueFrom(
		services.auth.usableAuthorizationHeader$,
		{ defaultValue: null },
	);
	const client = services.createApiClient({
		apiBaseUrl,
		selectedAuthSource,
		hasAuthorization: Boolean(authorization),
	});
	if (!client) return null;
	const { queryKey, queryFn } = options.query({
		client,
		apiBaseUrl,
		selectedAuthSource,
	});
	return queryClient
		.ensureQueryData<T[]>({ queryKey, queryFn })
		.catch(() => null);
}
