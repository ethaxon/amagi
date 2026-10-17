import { useAppServices } from "../app/services-context";
import type { MessageService } from "./service";

export function useAppCoreMessageService(): MessageService {
	return useAppServices().message;
}
