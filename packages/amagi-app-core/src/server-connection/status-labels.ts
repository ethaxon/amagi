import { StatusTone } from "../components/ui/status-text";
import type { SimpleMessageKey } from "../i18n";
import type { ConnectionStatus } from "./snapshot";

export function connectionStatusLabel(
	status: ConnectionStatus,
): SimpleMessageKey {
	switch (status) {
		case "checking":
			return "shell.checkingServer";
		case "reachable":
			return "shell.serverReachable";
		case "unreachable":
			return "shell.serverUnreachable";
		default:
			return "shell.serverNotChecked";
	}
}

export function connectionStatusTone(status: ConnectionStatus): StatusTone {
	switch (status) {
		case "reachable":
			return StatusTone.Ok;
		case "unreachable":
			return StatusTone.Error;
		case "checking":
			return StatusTone.Busy;
		default:
			return StatusTone.Idle;
	}
}
