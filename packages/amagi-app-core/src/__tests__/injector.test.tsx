import {
	type ClientRuntime,
	type ClientRuntimeSnapshot,
	defaultClientSettings,
} from "@ethaxon/amagi-auth-client";
import { InjectionToken } from "injection-js";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
	APP_CORE_HOST_CONFIG,
	AppCoreAuthenticatedHomePath,
	createAppCoreInjector,
	resolveAppCoreHostConfig,
} from "../infra/host";
import {
	AppCoreInjectorProvider,
	useAppCoreInjection,
} from "../infra/injector";

const APP_CORE_TEST_TOKEN = new InjectionToken<string>("APP_CORE_TEST_TOKEN");

function createRuntimeStub(
	snapshot?: Partial<ClientRuntimeSnapshot>,
): ClientRuntime {
	const nextSnapshot: ClientRuntimeSnapshot = {
		settings: defaultClientSettings("http://127.0.0.1:7800"),
		meta: null,
		connectionStatus: "unknown",
		connectionMessage: null,
		sessions: {},
		currentAuthSelection: null,
		...snapshot,
	};

	return {
		getSnapshot: () => nextSnapshot,
		subscribe: () => () => {},
		getAuthClient: () => null,
		authorizationHeader: () => null,
		updateSettings: async () => {},
		selectSource: () => {},
		refreshMeta: async () => null,
		ensureReady: async () => {},
		login: async () => {},
		logout: async () => {},
		dispose: () => {},
	};
}

function HostConfigProbe() {
	const hostConfig = useAppCoreInjection(APP_CORE_HOST_CONFIG);
	const value = useAppCoreInjection(APP_CORE_TEST_TOKEN);

	return (
		<div>
			<span>{hostConfig.authenticatedHomePath}</span>
			<span>{value}</span>
		</div>
	);
}

function MissingInjectorProbe() {
	useAppCoreInjection(APP_CORE_HOST_CONFIG);
	return null;
}

describe("AppCore injector", () => {
	it("merges host config defaults and exposes providers through React context", () => {
		const injector = createAppCoreInjector({
			clientRuntime: createRuntimeStub(),
			hostConfig: {
				authenticatedHomePath: AppCoreAuthenticatedHomePath.Sync,
				authenticatedHomeLabel: "Open sync",
			},
			providers: [
				{
					provide: APP_CORE_TEST_TOKEN,
					useValue: "wired",
				},
			],
		});

		expect(resolveAppCoreHostConfig(injector)).toEqual({
			shellEyebrow: "Amagi App Core",
			shellTitle: "Bookmark control plane",
			shellDescription:
				"The UI, UX, and routing shell now live in the shared app core. Hosts only provide auth runtime, data adapters, and capabilities.",
			authenticatedHomePath: "/sync",
			authenticatedHomeLabel: "Open sync",
		});

		const markup = renderToStaticMarkup(
			<AppCoreInjectorProvider injector={injector}>
				<HostConfigProbe />
			</AppCoreInjectorProvider>,
		);

		expect(markup).toContain("/sync");
		expect(markup).toContain("wired");
	});

	it("throws a clear error when the injector context is missing", () => {
		expect(() => renderToStaticMarkup(<MissingInjectorProbe />)).toThrow(
			"App core injector is not available in React context.",
		);
	});
});
