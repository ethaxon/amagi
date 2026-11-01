export function urlHost(url: string | null): string {
	if (!url || !URL.canParse(url)) {
		return url ?? "";
	}
	return new URL(url).host.replace(/^www\./, "") || url;
}

/** Accepts what people paste; returns null when it cannot become a URL. */
export function normalizeUrlInput(input: string): string | null {
	const trimmed = input.trim();
	if (trimmed.length === 0 || /\s/.test(trimmed)) {
		return null;
	}
	const hasScheme =
		/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ||
		/^(?:about|data|javascript|mailto|place):/i.test(trimmed);
	const candidate = hasScheme ? trimmed : `https://${trimmed}`;
	return URL.canParse(candidate) ? candidate : null;
}
