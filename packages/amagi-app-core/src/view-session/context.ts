import type { StandardSchemaV1 } from "@standard-schema/spec";
import { useMatch } from "@tanstack/solid-router";
import { isEqual } from "es-toolkit/predicate";
import {
	createContext,
	createEffect,
	createMemo,
	untrack,
	useContext,
} from "solid-js";
import { type ViewKey, ViewResource } from "./resource";
import type { ViewSessionService } from "./service";

declare module "@tanstack/solid-router" {
	interface StaticDataRouteOption {
		/**
		 * Whether a host may reopen on this page, and keep what its parts hold,
		 * given its search. Absent is no.
		 */
		resume?: true | ((search: Record<string, unknown>) => boolean);
		/** Crossing this boundary discards session resources. Nothing inside can be restored. */
		privateView?: true | ((search: Record<string, unknown>) => boolean);
	}
}

/** Absent only where a component is rendered without a router. */
export const ViewSessionContext = createContext<ViewSessionService | null>(
	null,
);

interface ViewMatch {
	staticData: import("@tanstack/solid-router").StaticDataRouteOption;
	search: object;
}

export function isPrivateView(match: ViewMatch) {
	const { privateView } = match.staticData;
	return typeof privateView === "function"
		? privateView({ ...match.search })
		: privateView === true;
}

export function mayResume(match: ViewMatch) {
	const { resume } = match.staticData;
	return (
		!isPrivateView(match) &&
		(typeof resume === "function"
			? resume({ ...match.search })
			: resume === true)
	);
}

/** A remount reuses the match's resource. Only a change of identity within
 * the binding or a confirmed route exit ends its lifetime. */
export function useRouteResource<T>(
	options: () => {
		key: ViewKey;
		schema: StandardSchemaV1<unknown, T>;
	},
) {
	const session = useContext(ViewSessionContext);
	const match = session
		? useMatch({ strict: false, shouldThrow: false })
		: () => undefined;
	const identity = createMemo(
		() => {
			const owner = match();
			return {
				matchId: owner?.id,
				key: options().key,
				resume: owner !== undefined && mayResume(owner),
			};
		},
		{ equals: isEqual },
	);
	const resource = createMemo(() => {
		const { matchId, key, resume } = identity();
		const { schema } = untrack(options);
		if (!session || !matchId || !resume) return new ViewResource<T>({ schema });
		return session.resource({ owner: { kind: "route", matchId }, key, schema });
	});
	let bound: ViewResource<T> | undefined;
	createEffect(resource, (current) => {
		if (bound !== current) bound?.release();
		bound = current;
	});
	return resource;
}
