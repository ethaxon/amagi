import { render } from "@solidjs/web";
import {
	createDashboardContainer,
	DashboardApp,
	DashboardBootstrapNotice,
} from "./dashboard-app";
import { registerServiceWorker } from "./service-worker";

/** Mounts the dashboard app after `ensurePolyfills()` has completed. */
export function mountDashboard(): Disposable {
	const rootElement = document.getElementById("root");
	if (!rootElement) {
		throw new Error("dashboard-web root element was not found");
	}

	const ownership = new DisposableStack();
	let mounted = true;
	ownership.defer(() => {
		mounted = false;
	});

	const container = createDashboardContainer();
	ownership.defer(() => {
		void container[Symbol.asyncDispose]();
	});

	void container.ready.then(
		(services) => {
			if (!mounted) return;
			ownership.defer(
				render(() => <DashboardApp services={services} />, rootElement),
			);
		},
		(error) => {
			if (!mounted) return;
			ownership.defer(
				render(
					() => (
						<DashboardBootstrapNotice
							message={String(error)}
							title="Dashboard bootstrap failed"
						/>
					),
					rootElement,
				),
			);
		},
	);

	// Vite serves modules the worker has no business with during development.
	if (import.meta.env.PROD) {
		registerServiceWorker();
	}

	return {
		[Symbol.dispose]() {
			ownership.dispose();
		},
	};
}
