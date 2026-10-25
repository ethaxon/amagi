/*
 * Network only. Bookmarks, sessions, and vaults stay off the disk, so this
 * worker stores nothing: it only says so when a page cannot be reached.
 */
const OFFLINE_PAGE = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Amagi</title>
<body style="font-family: system-ui, sans-serif; max-width: 28rem; margin: 20vh auto; padding: 0 1.5rem">
<h1 style="font-weight: 500">Amagi is not reachable</h1>
<p>Check the connection, then reload. Nothing was lost.</p>
</body>
</html>`;

const worker = /** @type {ServiceWorkerGlobalScope} */ (
	/** @type {unknown} */ (self)
);

worker.addEventListener("install", () => {
	worker.skipWaiting();
});

worker.addEventListener("activate", (event) => {
	event.waitUntil(worker.clients.claim());
});

worker.addEventListener("fetch", (event) => {
	const { request } = event;
	const url = new URL(request.url);
	// Everything but the app's own pages goes to the network untouched.
	if (
		request.mode !== "navigate" ||
		request.method !== "GET" ||
		url.origin !== worker.location.origin ||
		url.pathname === "/api" ||
		url.pathname.startsWith("/api/")
	) {
		return;
	}
	event.respondWith(
		fetch(request).catch(
			() =>
				new Response(OFFLINE_PAGE, {
					status: 503,
					headers: {
						"cache-control": "no-store",
						"content-type": "text/html; charset=utf-8",
					},
				}),
		),
	);
});
