import { OriginPermission } from "@ethaxon/amagi-app-core/app/ports";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ExtensionPageApi } from "../pages/browser-api";

/**
 * Grants this extension one self-hosted origin. Browsers without the permissions
 * API have nothing to grant.
 */
export const ExtensionOriginPermissionLive = Layer.effect(
	OriginPermission,
	Effect.gen(function* () {
		const browserApi = yield* ExtensionPageApi;
		return async (origin: string) => {
			const { permissions } = browserApi;
			if (!permissions) {
				return true;
			}
			// Match patterns carry no port.
			const requested = { origins: [`https://${new URL(origin).hostname}/*`] };
			try {
				// First, because Firefox only allows it before anything is awaited. It
				// does not prompt for what is already granted.
				return await permissions.request(requested);
			} catch {
				return permissions.contains(requested);
			}
		};
	}),
);
