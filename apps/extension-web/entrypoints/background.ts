import { browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
import { registerBackgroundListeners } from "../src/background/register-listeners";

export default defineBackground({
	// Build the worker separately so lazy service imports never use the page preload helper.
	main() {
		// Registers every MV3 wakeup listener synchronously in turn 1, then awaits
		// ensurePolyfills() before loading and constructing background services.
		registerBackgroundListeners({ browser });
	},
});
