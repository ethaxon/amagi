import { RouterProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";

import { ExtensionProviders } from "../../src/ui/providers";
import { createExtensionRouter } from "../../src/ui/router";
import "../../../../packages/amagi-bookmark-ui/src/styles.css";

const rootNode = document.getElementById("root");
const router = createExtensionRouter({
	defaultRouteId: "settings",
	surface: "sidepanel",
});

if (rootNode) {
	createRoot(rootNode).render(
		<ExtensionProviders>
			<RouterProvider router={router} />
		</ExtensionProviders>,
	);
}
