import { Subject } from "rxjs";

import type { ExtensionMessageType } from "../extension/messaging";
import type { ExtensionViewState } from "../extension/state";

export type ExtensionRuntimeEvent =
	| {
			type: "manual-sync:started";
			messageType:
				| typeof ExtensionMessageType.Preview
				| typeof ExtensionMessageType.Apply;
	  }
	| {
			type: "manual-sync:completed";
			state: ExtensionViewState;
	  }
	| {
			type: "manual-sync:failed";
			error: string;
	  };

export const extensionRuntimeEvents$ = new Subject<ExtensionRuntimeEvent>();
