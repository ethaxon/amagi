import { browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
import { registerBackgroundListeners } from "../src/background/register-listeners";

declare const __AMAGI_DEV_READY_URL__: string | null;

export default defineBackground({
	// Build the worker separately so lazy service imports never use the page preload helper.
	main() {
		// Registers every MV3 wakeup listener synchronously in turn 1, then awaits
		// ensurePolyfills() before loading and constructing background services.
		const { ready } = registerBackgroundListeners({ browser });
		if (import.meta.env.DEV && typeof __AMAGI_DEV_READY_URL__ === "string") {
			const url = __AMAGI_DEV_READY_URL__;
			void ready
				.then(() => fetch(url, { method: "POST" }))
				.catch((error) =>
					console.error("Amagi development worker startup failed", error),
				);
		}
	},
});
