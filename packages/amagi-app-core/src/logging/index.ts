export const ClientLogLevel = {
	Error: "error",
	Warn: "warn",
	Info: "info",
	Debug: "debug",
	Trace: "trace",
} as const;
export type ClientLogLevel =
	(typeof ClientLogLevel)[keyof typeof ClientLogLevel];
