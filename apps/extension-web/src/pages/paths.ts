/** Extension HTML entry paths accepted by `browser.runtime.getURL`. */
export type ExtensionPagePath =
	| `/options.html${string}`
	| `/popup.html${string}`
	| `/sidepanel.html${string}`;
