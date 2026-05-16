import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { DashboardProviders } from "./app/providers";
import { dashboardRouter } from "./app/router";
import "../../../packages/amagi-bookmark-ui/src/styles.css";
import "./styles.css";

const rootElement = document.getElementById("root");

if (!rootElement) {
	throw new Error("dashboard-web root element was not found");
}

createRoot(rootElement).render(
	<StrictMode>
		<DashboardProviders>
			<RouterProvider router={dashboardRouter} />
		</DashboardProviders>
	</StrictMode>,
);
