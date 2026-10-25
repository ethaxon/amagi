import type { AppCoreNativeResourceGrant } from "../api-client";
import { encodeBase64Url } from "../resource-grants";

export const ASSET_ID = "0196abcd-ef01-7234-9567-89abcdef0123";
export const TEST_RESOURCE_USER_ID = "01961234-5678-7abc-8def-0123456789ab";

export function createFixtureResourceGrant(options?: {
	userId?: string;
	issuedAtSeconds?: number;
	signatureByte?: number;
}): AppCoreNativeResourceGrant {
	const issuedAt =
		options?.issuedAtSeconds ??
		Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);
	const expiresAt = issuedAt + 3600;
	const identifier = JSON.stringify({
		v: 1,
		kid: "0123456789abcdef0123456789abcdef",
		audience: "urn:amagi:native-resources",
		userId: options?.userId ?? TEST_RESOURCE_USER_ID,
		scope: "native-resource:read",
		issuedAt,
		expiresAt,
		childTtlSeconds: 300,
	});
	const signature = new Uint8Array(32).fill(options?.signatureByte ?? 7);
	const grant = JSON.stringify({
		v: 2,
		i64: encodeBase64Url(new TextEncoder().encode(identifier)),
		c: [],
		s64: encodeBase64Url(signature),
	});
	return {
		grant,
		issuedAt: Temporal.Instant.fromEpochMilliseconds(
			issuedAt * 1000,
		).toString(),
		expiresAt: Temporal.Instant.fromEpochMilliseconds(
			expiresAt * 1000,
		).toString(),
		childTtlSeconds: 300,
	};
}
