import { ClientLogLevel } from "../logging";

export interface DevToolSettings {
	logLevel: ClientLogLevel;
}

export function normalizeDevToolSettings(stored: {
	logLevel?: unknown;
}): DevToolSettings {
	return {
		logLevel:
			Object.values(ClientLogLevel).find(
				(level) => level === stored.logLevel,
			) ?? ClientLogLevel.Info,
	};
}
