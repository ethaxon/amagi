import type { ConnectionStatus } from "../endpoints/core";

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
): "badge-success" | "badge-error" | "badge-info" | "badge-outline" {
	switch (status) {
		case "reachable":
			return "badge-success";
		case "unreachable":
			return "badge-error";
		case "checking":
			return "badge-info";
		default:
			return "badge-outline";
	}
}
