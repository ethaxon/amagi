import type { JSX } from "@solidjs/web";
import { isEqual } from "es-toolkit/predicate";
import {
	type Accessor,
	createContext,
	createMemo,
	onCleanup,
	untrack,
	useContext,
} from "solid-js";
import type { HostPresentation } from "../app/presentation";
import { useAppServices } from "../app/services-context";
import type { ResourceGrantClient } from "./web";

type NativeResources = {
	service: Accessor<ResourceGrantClient>;
	observeNearViewport: HostPresentation["observeNearViewport"];
};
const NativeResourceContext = createContext<NativeResources | null>(null);

/**
 * Owns one resource grant client per signed-in server/source connection.
 * Switching servers, switching OIDC sources, or signing out disposes the old
 * service and immediately clears its in-memory primary Macaroon grant.
 */
export function NativeResourceProvider(props: { children?: JSX.Element }) {
	const {
		hostConfig,
		apiClient: client,
		apiBaseUrl,
		selectedAuthSource,
	} = useAppServices();
	const connection = createMemo(
		() => ({
			apiBaseUrl: apiBaseUrl(),
			selectedAuthSource: selectedAuthSource(),
		}),
		{ equals: isEqual },
	);
	const service = createMemo(() => {
		const { apiBaseUrl: currentApiBaseUrl } = connection();
		const created = hostConfig.presentation.createResourceGrants({
			apiBaseUrl: currentApiBaseUrl,
			issue: async (signal) => {
				// Read the active connection when requesting a grant.
				const activeClient = untrack(client);
				if (!activeClient) {
					throw new Error("API client is unavailable");
				}
				return activeClient.issueResourceGrant({ signal });
			},
		});
		onCleanup(() => created[Symbol.dispose]());
		return created;
	});

	return (
		<NativeResourceContext
			value={{
				service,
				observeNearViewport: hostConfig.presentation.observeNearViewport,
			}}
		>
			{props.children}
		</NativeResourceContext>
	);
}

/** `null` outside the signed-in app, where no native resource grants can be issued. */
export function useOptionalNativeResources(): NativeResources | null {
	return useContext(NativeResourceContext);
}
