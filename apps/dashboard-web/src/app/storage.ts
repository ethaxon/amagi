import { Storage } from "@ethaxon/amagi-app-core/app/ports";
import {
	createMemoryStorageArea,
	createStorageAreaForWeb,
	createStorageService,
} from "@ethaxon/amagi-app-core/storage";
import * as Layer from "effect/Layer";

// Rebuilding the service container in this document must retain realm data.
const realm = createMemoryStorageArea();

export const DashboardStorageLive = Layer.sync(Storage, () => {
	function area(key: "localStorage" | "sessionStorage") {
		try {
			const storage = globalThis[key];
			if (typeof storage?.getItem === "function")
				return createStorageAreaForWeb(storage);
		} catch {
			// Browsers may deny access to a storage getter for this origin.
		}
		return null;
	}
	const session = area("sessionStorage");
	return createStorageService({
		realm,
		local: area("localStorage"),
		session: session ? { area: session, shared: false } : null,
	});
});
