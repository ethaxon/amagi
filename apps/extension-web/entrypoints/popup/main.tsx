import { ensurePolyfills } from "@ethaxon/amagi-app-core/polyfills";

await ensurePolyfills();
const rootNode = document.getElementById("root");
if (rootNode) {
	const { mountPopup } = await import("../../src/pages/mount-popup");
	const mounted = mountPopup(rootNode);
	import.meta.hot?.dispose(() => mounted[Symbol.dispose]());
}
