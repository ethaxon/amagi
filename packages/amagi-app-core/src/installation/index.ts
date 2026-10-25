import { update } from "idb-keyval";
import { createCryptoServiceForStd } from "../crypto";
import type { StorageArea } from "../storage/service";

export const ClientApp = {
	Dashboard: "amagi-dashboard",
	Extension: "amagi-extension",
} as const;
export type ClientApp = (typeof ClientApp)[keyof typeof ClientApp];

export interface ClientInstallation {
	clientApp: ClientApp;
	installationId: string;
}
export type ClientInstallationLoader = (options: {
	clientApp: ClientApp;
	storage: StorageArea;
}) => Promise<ClientInstallation>;

export const loadInstallationForWeb: ClientInstallationLoader = async (
	options,
) => {
	const key = `amagi.spoke.${options.clientApp}`;
	async function load() {
		let id = await options.storage.getRaw(key);
		if (!id) {
			id = createCryptoServiceForStd().randomUuid();
			await options.storage.setRaw(key, id);
		}
		return id;
	}
	// The origin lock covers simultaneous first use in tabs and extension contexts.
	let installationId: string;
	if (globalThis.navigator?.locks) {
		installationId = await navigator.locks.request(key, load);
	} else if (typeof indexedDB !== "undefined") {
		// Plain HTTP Dashboard deployments do not expose Web Locks.
		let stored = "";
		await update<string>(key, (current) => {
			stored = current ?? createCryptoServiceForStd().randomUuid();
			return stored;
		});
		installationId = stored;
	} else {
		installationId = await load();
	}
	return { clientApp: options.clientApp, installationId };
};
