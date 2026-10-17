import { render } from "@solidjs/web";
import {
	createDashboardContainer,
	DashboardApp,
	DashboardBootstrapNotice,
} from "./app/providers";
import "@ethaxon/amagi-app-core/globals.css";
import "./styles.css";

const rootElement = document.getElementById("root");

if (!rootElement) {
	throw new Error("dashboard-web root element was not found");
}

const container = createDashboardContainer();
let mounted = true;
let disposeRender: (() => void) | null = null;

void container.ready.then(
	(services) => {
		if (!mounted) return;
		disposeRender = render(
			() => <DashboardApp services={services} />,
			rootElement,
		);
	},
	(error) => {
		if (!mounted) return;
		disposeRender = render(
			() => (
				<DashboardBootstrapNotice
					message={String(error)}
					title="Dashboard bootstrap failed"
				/>
			),
			rootElement,
		);
	},
);

import.meta.hot?.dispose(() => {
	mounted = false;
	disposeRender?.();
	void container.dispose();
});
