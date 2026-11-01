import { CaptureRequest } from "@ethaxon/amagi-app-core/app/ports";
import { type } from "arktype";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ExtensionPageApi } from "../pages/browser-api";
import { isWebUrl, TAKE_CAPTURE } from "./menu-click";

const capturedPage = type({ url: "string", title: "string" });

export const ExtensionCaptureRequestLive = Layer.effect(
	CaptureRequest,
	Effect.gen(function* () {
		const { runtime } = yield* ExtensionPageApi;
		return async () => {
			const page = await runtime.sendMessage({ type: TAKE_CAPTURE });
			return capturedPage.allows(page) && isWebUrl(page.url) ? page : null;
		};
	}),
);
