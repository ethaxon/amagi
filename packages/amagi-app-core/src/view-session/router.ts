import type { RegisteredRouter } from "@tanstack/solid-router";
import { isPrivateView, mayResume } from "./context";
import type { ViewSessionService } from "./service";

/** Preloading and cancelled navigation never commit a new set of matches. */
export function observeViewSession(
	router: RegisteredRouter,
	viewSession: ViewSessionService,
) {
	return router.subscribe("onResolved", () => {
		const { location, matches } = router.state;
		const page = matches.at(-1);
		const privateView = matches.some(isPrivateView);
		viewSession.enter({
			index: location.state.__TSR_index,
			privateView,
			url:
				page &&
				!privateView &&
				matches.every((match) => match.status === "success") &&
				mayResume(page)
					? location.pathname +
						(router.options.stringifySearch?.(page._strictSearch) ?? "")
					: null,
			routeMatchIds: matches.map((match) => match.id),
		});
	});
}
