import {
	type ClientRuntime,
	type ClientRuntimeSnapshot,
	ConnectionStatus,
	defaultClientSettings,
} from "@ethaxon/amagi-auth-client";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { AppLayout } from "../components/layout/app-layout";
import { createAppCoreInjector } from "../infra/host";
import { AppCoreInjectorProvider } from "../infra/injector";

const { mockLocation } = vi.hoisted(() => ({
	mockLocation: { pathname: "/welcome" },
}));

type MockLinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & {
	children?: ReactNode;
	to: string;
};

vi.mock("@tanstack/react-router", async () => {
	const react = await import("react");

	return {
		Link: ({ children, to, ...props }: MockLinkProps) =>
			react.createElement("a", { ...props, href: to }, children),
		useLocation: () => mockLocation,
	};
});

function createRuntimeStub(
	snapshot?: Partial<ClientRuntimeSnapshot>,
): ClientRuntime {
	const nextSnapshot: ClientRuntimeSnapshot = {
		settings: {
			...defaultClientSettings("http://127.0.0.1:7800"),
			enabledAuthSources: ["default"],
			selectedAuthSource: "default",
		},
		meta: null,
		connectionStatus: ConnectionStatus.Unknown,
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

describe("AppLayout", () => {
	it("keeps welcome and client settings visible before sign-in while hiding protected nav", () => {
		mockLocation.pathname = "/welcome";
		const injector = createAppCoreInjector({
			clientRuntime: createRuntimeStub(),
			hostConfig: {
				shellEyebrow: "Extension Popup",
				shellTitle: "Sync and cloud bookmarks",
			},
		});

		const markup = renderToStaticMarkup(
			<AppCoreInjectorProvider injector={injector}>
				<AppLayout>
					<div>Welcome route body</div>
				</AppLayout>
			</AppCoreInjectorProvider>,
		);

		expect(markup).toContain("Extension Popup");
		expect(markup).toContain("Sync and cloud bookmarks");
		expect(markup).toContain("Welcome");
		expect(markup).toContain("Client Settings");
		expect(markup).toContain("Welcome route body");
		expect(markup).not.toContain('href="/libraries"');
		expect(markup).not.toContain('href="/search"');
		expect(markup).not.toContain('href="/sync"');
	});
});
