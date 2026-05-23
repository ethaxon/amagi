import type { ConnectionStatus } from "../auth/client-meta";

export function hasUsableAuthorizationHeader(
	header: string | null | undefined,
): boolean {
	return typeof header === "string" && header.trim().length > 0;
}

export function connectionStatusLabel(status: ConnectionStatus): string {
	switch (status) {
		case "checking":
			return "Checking server";
		case "reachable":
			return "Server reachable";
		case "unreachable":
			return "Server unreachable";
		default:
			return "Server unknown";
	}
}

export function connectionStatusTone(
	status: ConnectionStatus,
): "default" | "secondary" | "destructive" | "outline" {
	switch (status) {
		case "reachable":
			return "default";
		case "unreachable":
			return "destructive";
		case "checking":
			return "secondary";
		default:
			return "outline";
	}
}
