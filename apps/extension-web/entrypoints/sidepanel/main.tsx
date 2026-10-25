import "../../src/styles.css";

import { ensurePolyfills } from "@ethaxon/amagi-app-core/polyfills";

await ensurePolyfills();
const rootNode = document.getElementById("root");
if (rootNode) {
	const { mountExtension } = await import("../../src/pages/mount");
	const mounted = mountExtension(rootNode, "sidepanel");
	import.meta.hot?.dispose(() => mounted[Symbol.dispose]());
}
