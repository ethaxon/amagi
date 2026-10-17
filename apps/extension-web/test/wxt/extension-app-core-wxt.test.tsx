// @vitest-environment happy-dom

import { cleanup, render } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";

import {
	createExtensionContainer,
	ExtensionApp,
} from "../../src/app/providers";

describe("extension AppCore host", () => {
	beforeEach(() => {
		fakeBrowser.reset();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it("renders the shared AppCore shell immediately before async config bootstrap completes", async () => {
		const appContainer = createExtensionContainer("options");
		const services = await appContainer.ready;
		const { container } = render(() => (
			<ExtensionApp services={services} surface="options" />
		));
		const markup = container.innerHTML;
		await appContainer.dispose();

		expect(markup).not.toContain("Loading extension shell");
		expect(markup).not.toContain(
			"Loading client settings from browser storage...",
		);
	});
});
