import type { CryptoService } from "../crypto";
import type {
	ResourceGrantClient,
	ResourceGrantServiceOptions,
} from "../resource-grants/web";
import { ResourceGrantServiceForWeb } from "../resource-grants/web";

export interface HostPresentation {
	readonly languages: readonly string[];
	readonly commandShortcut: string;
	readonly pageOrigin?: string;
	writeClipboardText(text: string): Promise<void>;
	downloadText(file: {
		text: string;
		filename: string;
		contentType: string;
	}): void;
	observeNearViewport(element: Element, onReveal: () => void): () => void;
	createResourceGrants(
		options: Pick<ResourceGrantServiceOptions, "apiBaseUrl" | "issue">,
	): ResourceGrantClient;
}

export function createPresentationForWeb({
	crypto,
}: {
	crypto: Pick<CryptoService, "hmacSha256">;
}): HostPresentation {
	return {
		get languages() {
			return navigator.languages.length
				? navigator.languages
				: [navigator.language];
		},
		get commandShortcut() {
			return /Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘K" : "Ctrl K";
		},
		get pageOrigin() {
			const origin = location.origin;
			return origin === "null" ? undefined : origin;
		},
		async writeClipboardText(text) {
			await navigator.clipboard.writeText(text);
		},
		downloadText({ text, filename, contentType }) {
			const url = URL.createObjectURL(new Blob([text], { type: contentType }));
			try {
				const anchor = document.createElement("a");
				anchor.href = url;
				anchor.download = filename;
				anchor.click();
			} finally {
				setTimeout(() => URL.revokeObjectURL(url), 0);
			}
		},
		observeNearViewport: observeNearViewportForWeb,
		createResourceGrants(options) {
			return new ResourceGrantServiceForWeb({
				...options,
				crypto,
				isVisible: () => document.visibilityState !== "hidden",
				onVisibilityChange(listener) {
					document.addEventListener("visibilitychange", listener);
					return () =>
						document.removeEventListener("visibilitychange", listener);
				},
			});
		},
	};
}

const revealCallbacks = new WeakMap<Element, () => void>();
let sharedObserver: IntersectionObserver | null = null;
let sharedObserverCtor: typeof IntersectionObserver | null = null;

function observeNearViewportForWeb(
	element: Element,
	onReveal: () => void,
): () => void {
	const Observer = globalThis.IntersectionObserver;
	if (typeof Observer !== "function") {
		onReveal();
		return () => {};
	}
	if (!sharedObserver || sharedObserverCtor !== Observer) {
		sharedObserver = new Observer(
			(entries, observer) => {
				for (const entry of entries) {
					if (!entry.isIntersecting) {
						continue;
					}
					const callback = revealCallbacks.get(entry.target);
					revealCallbacks.delete(entry.target);
					observer?.unobserve?.(entry.target);
					callback?.();
				}
			},
			{ rootMargin: "200px" },
		);
		sharedObserverCtor = Observer;
	}
	const observer = sharedObserver;
	revealCallbacks.set(element, onReveal);
	observer.observe(element);
	return () => {
		revealCallbacks.delete(element);
		observer.unobserve?.(element);
	};
}
