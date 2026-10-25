function parseBaseUrl(value: string): URL {
	const url = URL.parse(value);
	if (
		!url ||
		!["http:", "https:"].includes(url.protocol) ||
		url.username ||
		url.password ||
		url.search ||
		url.hash
	)
		throw new Error(
			"--url must be an HTTP(S) base URL without credentials, a query, or a fragment.",
		);

	if (!url.pathname.endsWith("/")) url.pathname += "/";
	return url;
}

async function request(baseUrl: URL, endpoint: string): Promise<Response> {
	try {
		return await fetch(new URL(endpoint.slice(1), baseUrl), {
			redirect: "error",
			signal: AbortSignal.timeout(5_000),
		});
	} catch (error) {
		if (error instanceof Error && error.name === "TimeoutError")
			throw new Error("Request timed out.");
		throw new Error("Could not reach the API endpoint.");
	}
}

async function readJson(response: Response): Promise<unknown> {
	try {
		return await response.json();
	} catch {
		throw new Error(
			`HTTP ${response.status} returned an unreadable JSON response.`,
		);
	}
}

export async function probeApi(value: string) {
	const baseUrl = parseBaseUrl(value);
	return Promise.all(
		["/api/healthz", "/api/readyz"].map(async (endpoint) => {
			try {
				const response = await request(baseUrl, endpoint);
				if (!response.ok) {
					await response.body?.cancel();
					return { endpoint, ok: false, detail: `HTTP ${response.status}` };
				}
				const body = await readJson(response);
				const ok =
					typeof body === "object" &&
					body !== null &&
					"service" in body &&
					body.service === "amagi-api-server" &&
					"status" in body &&
					body.status === "ok";
				return {
					endpoint,
					ok,
					detail: `HTTP ${response.status} ${ok ? "ok" : "unexpected Amagi status"}`,
				};
			} catch (error) {
				return {
					endpoint,
					ok: false,
					detail: error instanceof Error ? error.message : String(error),
				};
			}
		}),
	);
}

export async function getOpenApi(value: string): Promise<unknown> {
	const endpoint = "/api/openapi.json";
	const response = await request(parseBaseUrl(value), endpoint);
	if (!response.ok) {
		await response.body?.cancel();
		throw new Error(`${endpoint}: HTTP ${response.status}`);
	}
	const document = await readJson(response);
	if (
		typeof document !== "object" ||
		document === null ||
		!("openapi" in document) ||
		typeof document.openapi !== "string" ||
		!("paths" in document) ||
		typeof document.paths !== "object" ||
		document.paths === null ||
		Array.isArray(document.paths)
	)
		throw new Error(`${endpoint}: expected an OpenAPI document.`);
	return document;
}
