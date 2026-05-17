import { createRoot } from "react-dom/client";
import "@ethaxon/amagi-app-core/globals.css";

import { ExtensionApp } from "../../src/app/providers";

const rootNode = document.getElementById("root");

if (rootNode) {
	createRoot(rootNode).render(<ExtensionApp surface="sidepanel" />);
}
