import type { AppCoreManualSyncClient } from "@ethaxon/amagi-app-core";
import type { BrowserLike } from "@ethaxon/amagi-app-core/infra/webext";
import {
	manualSyncResultToViewState,
	requestExtensionStatus,
	requestManualSync,
} from "../extension/background";
import { ExtensionMessageType } from "../extension/messaging";

export function createExtensionManualSyncClient(
	browserApi: BrowserLike,
): AppCoreManualSyncClient {
	return {
		readState: () => requestExtensionStatus(browserApi),
		runPreview: () =>
			requestManualSync(browserApi, {
				type: ExtensionMessageType.Preview,
			}).then(manualSyncResultToViewState),
		runApply: () =>
			requestManualSync(browserApi, {
				type: ExtensionMessageType.Apply,
			}).then(manualSyncResultToViewState),
	};
}
