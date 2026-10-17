export const MessageLevel = {
	Success: "success",
	Info: "info",
	Warning: "warning",
	Error: "error",
	Loading: "loading",
} as const;

export type MessageLevel = (typeof MessageLevel)[keyof typeof MessageLevel];
