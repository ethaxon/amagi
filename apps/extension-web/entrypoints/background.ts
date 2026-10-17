import { browser } from "wxt/browser";

import { createBackgroundController } from "../src/extension/background";

export default defineBackground(() => {
	const controller = createBackgroundController({ browser });
	browser.runtime.onMessage.addListener(
		(message: unknown, _sender, sendResponse: (response: unknown) => void) => {
			void controller
				.handleMessage(message)
				.then((response) => sendResponse(response))
				.catch((error: unknown) => {
					sendResponse({
						status: "error",
						message: error instanceof Error ? error.message : String(error),
						previewSummary: null,
					});
				});

			return true;
		},
	);
});
