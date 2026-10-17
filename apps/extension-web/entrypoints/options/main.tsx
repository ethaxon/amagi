import "@ethaxon/amagi-app-core/globals.css";

import { mountExtension } from "../../src/app/mount";

const rootNode = document.getElementById("root");

if (rootNode) {
	const dispose = mountExtension(rootNode, "options");
	import.meta.hot?.dispose(dispose);
}
