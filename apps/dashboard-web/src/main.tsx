import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { DashboardApp } from "./app/providers";
import "@ethaxon/amagi-app-core/globals.css";
import "./styles.css";

const rootElement = document.getElementById("root");

if (!rootElement) {
	throw new Error("dashboard-web root element was not found");
}

createRoot(rootElement).render(
	<StrictMode>
		<DashboardApp />
	</StrictMode>,
);
