import {
	APP_CORE_CLIENT_RUNTIME,
	resolveAppCoreHostConfig,
} from "@ethaxon/amagi-app-core/infra/host";
import {
	isClientRuntimeAuthenticated,
	isClientRuntimeConfigured,
} from "@ethaxon/amagi-app-core/infra/runtime";
import type { ClientRuntime } from "@ethaxon/amagi-auth-client";
import type { Injector } from "injection-js";

async function prepareRuntime(injector: Injector) {
	const runtime = injector.get<ClientRuntime>(APP_CORE_CLIENT_RUNTIME);
	await runtime.refreshMeta();
	await runtime.ensureReady();
	return runtime.getSnapshot();
}

export async function redirectAuthenticatedUsers(injector: Injector) {
	const snapshot = await prepareRuntime(injector);
	return isClientRuntimeAuthenticated(snapshot)
		? resolveAppCoreHostConfig(injector).authenticatedHomePath
		: null;
}

export async function requireAuthenticatedRoute(injector: Injector) {
	const snapshot = await prepareRuntime(injector);
	if (!isClientRuntimeConfigured(snapshot)) {
		return "/client-settings";
	}
	return isClientRuntimeAuthenticated(snapshot) ? null : "/welcome";
}
