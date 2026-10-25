import { Storage } from "@ethaxon/amagi-app-core/app/ports";
import {
	createMemoryStorageArea,
	createStorageAreaForWeb,
} from "@ethaxon/amagi-app-core/storage";
import * as Layer from "effect/Layer";
export const DashboardStorageLive = Layer.sync(Storage, () => {
	function area(key: "localStorage" | "sessionStorage") {
		try {
			const storage = globalThis[key];
			if (typeof storage?.getItem === "function")
				return createStorageAreaForWeb(storage);
		} catch {
			// Browsers may deny access to a storage getter for this origin.
		}
		return createMemoryStorageArea();
	}
	return { local: area("localStorage"), session: area("sessionStorage") };
});
