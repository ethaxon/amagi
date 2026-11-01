import { useQuery } from "@tanstack/solid-query";
import { createEffect, createMemo, createSignal } from "solid-js";
import { useAppServices } from "../app";
import { apiVaultLibrariesQueryKey, type ListConnection } from "./query-keys";

export function vaultLibrariesQuery({ client, ...connection }: ListConnection) {
	return {
		queryKey: apiVaultLibrariesQueryKey(connection),
		queryFn: async () => {
			if (!client) throw new Error("API client is unavailable");
			return client.listVaultLibraries();
		},
	};
}

/** A private result ceases to be displayable even if no new request is made. */
export function useVaultLibraries(enabled: () => boolean = () => true) {
	const { apiClient, apiBaseUrl, selectedAuthSource } = useAppServices();
	const query = useQuery(() => {
		const client = apiClient();
		return {
			...vaultLibrariesQuery({
				client,
				apiBaseUrl: apiBaseUrl(),
				selectedAuthSource: selectedAuthSource(),
			}),
			enabled: enabled() && !!client,
			staleTime: 0,
		};
	});
	const libraries = createMemo(() =>
		query.isSuccess && enabled()
			? (query.data ?? []).filter((row) => row.kind === "vault")
			: [],
	);
	const [tick, setTick] = createSignal(0);
	const grants = createMemo(() => {
		const now = Math.max(tick(), Temporal.Now.instant().epochMilliseconds);
		return libraries().flatMap((vault) => {
			if (!vault.unlocked || !vault.unlockSessionId || !vault.expiresAt)
				return [];
			const until = Temporal.Instant.from(vault.expiresAt).epochMilliseconds;
			return until > now ? [{ vault, until }] : [];
		});
	});
	createEffect(grants, (active) => {
		if (!active.length) return;
		const until = Math.min(...active.map((entry) => entry.until));
		const timer = setTimeout(
			() => setTick(Temporal.Now.instant().epochMilliseconds),
			Math.min(
				2147483647,
				Math.max(1, until - Temporal.Now.instant().epochMilliseconds),
			),
		);
		return () => clearTimeout(timer);
	});
	return { query, libraries, grants };
}
