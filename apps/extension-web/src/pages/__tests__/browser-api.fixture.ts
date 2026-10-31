import type { Storage } from "@ethaxon/amagi-app-core/app/ports";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { WebExtensionBookmarksApi } from "../../bookmarks/webextension-api";
import type { ExtensionStorageAreaApi } from "../../storage/api";
import {
	ExtensionStorageApi,
	type ExtensionStorageApiTrait,
} from "../../storage/api";
import { ExtensionStorageLive } from "../../storage/extension-storage";
import { ExtensionPageApi, type ExtensionPageApiTrait } from "../browser-api";
export type TestExtensionPageApi = ExtensionPageApiTrait &
	ExtensionStorageApiTrait;

export interface TestExtensionPageApiOverrides {
	bookmarks?: WebExtensionBookmarksApi;
	runtime?: Partial<ExtensionPageApiTrait["runtime"]>;
	storage?: ExtensionStorageApiTrait["storage"];
	tabs?: ExtensionPageApiTrait["tabs"];
	windows?: ExtensionPageApiTrait["windows"];
	permissions?: ExtensionPageApiTrait["permissions"];
}

const emptyBookmarks: WebExtensionBookmarksApi = {
	getTree: async () => [],
	create: async () => {
		throw new Error("test browser bookmarks.create not mocked");
	},
	update: async () => {
		throw new Error("test browser bookmarks.update not mocked");
	},
	move: async () => {
		throw new Error("test browser bookmarks.move not mocked");
	},
};

const emptyStorageArea: ExtensionStorageAreaApi = {
	get: async () => ({}),
	set: async () => {},
};

/** Builds a minimal valid foreground UI + storage browser mock. */
export function createTestExtensionPageApi(
	overrides: TestExtensionPageApiOverrides = {},
): TestExtensionPageApi {
	const { runtime, ...rest } = overrides;
	return {
		bookmarks: emptyBookmarks,
		storage: { local: emptyStorageArea },
		...rest,
		runtime: {
			getURL: (path) => `chrome-extension://amagi${path}`,
			sendMessage: async () => undefined,
			...runtime,
		},
	};
}

/** Builds one extension UI adapter over a foreground UI browser and returns its service. */
export function resolveWithExtensionPageApi<A, I>(
	service: Effect.Effect<A | null, never, I>,
	layer: Layer.Layer<I, never, ExtensionPageApi | Storage>,
	browserApi: TestExtensionPageApi,
): A {
	const resolved = Effect.runSync(
		Effect.provide(
			service,
			layer.pipe(
				Layer.provide(ExtensionStorageLive),
				Layer.provide(Layer.succeed(ExtensionPageApi, browserApi)),
				Layer.provide(Layer.succeed(ExtensionStorageApi, browserApi)),
			),
		),
	);
	if (resolved === null) {
		throw new Error("extension adapter resolved to null");
	}
	return resolved;
}
