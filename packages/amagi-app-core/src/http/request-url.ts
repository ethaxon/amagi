export function normalizeHttpApiBaseUrl(
	value: string | URL | null | undefined,
): URL | null {
	if (value === null || value === undefined) {
		return null;
	}

	const trimmed =
		typeof value === "string" ? value.trim() : value.toString().trim();
	if (!trimmed) {
		return null;
	}

	return new URL(trimmed.endsWith("/") ? trimmed : `${trimmed}/`);
}

export function resolveHttpRequestTarget(options: {
	url: string | URL;
	apiBaseUrl?: string | URL | null;
}): {
	resolvedUrl: URL;
	normalizedApiBase: URL | null;
} {
	const normalizedApiBase = normalizeHttpApiBaseUrl(options.apiBaseUrl);

	if (options.url instanceof URL) {
		return {
			resolvedUrl: new URL(options.url.toString()),
			normalizedApiBase,
		};
	}

	try {
		return {
			resolvedUrl: new URL(options.url),
			normalizedApiBase,
		};
	} catch {
		if (!normalizedApiBase) {
			throw new Error("HttpService requires apiBaseUrl when url is relative.");
		}

		return {
			resolvedUrl: new URL(
				options.url.replace(/^\/api\//, "api/"),
				normalizedApiBase,
			),
			normalizedApiBase,
		};
	}
}
