/**
 * Makes the dashboard installable. Nothing waits for it: without a worker the
 * app is the same app in a browser tab.
 */
export function registerServiceWorker(): void {
	const { serviceWorker } = globalThis.navigator ?? {};
	if (!serviceWorker) {
		return;
	}
	const register = () => {
		void serviceWorker.register("/sw.js").catch(() => undefined);
	};
	if (document.readyState === "complete") {
		register();
	} else {
		globalThis.addEventListener("load", register, { once: true });
	}
}
