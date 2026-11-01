import { BootScreen } from "@ethaxon/amagi-app-core/boot-screen";
import { render } from "@solidjs/web";
import {
	createExtensionContainer,
	ExtensionApp,
	ExtensionBootstrapNotice,
	type ExtensionSurface,
	resolveExtensionInitialPath,
} from "./extension-page";

export function mountExtension(
	element: HTMLElement,
	surface: ExtensionSurface,
): Disposable {
	const ownership = new DisposableStack();
	let mounted = true;
	ownership.defer(() => {
		mounted = false;
	});
	const container = createExtensionContainer(surface);
	ownership.defer(() => {
		void container[Symbol.asyncDispose]();
	});
	// The popup's page already shows this screen, before any script has loaded.
	let disposeRender =
		element.childElementCount > 0
			? () => element.replaceChildren()
			: render(() => <BootScreen />, element);
	ownership.defer(() => {
		disposeRender();
	});

	void container.ready
		.then(async (services) => {
			const initialPath = resolveExtensionInitialPath(surface);
			const resumedPages = await services.viewSession.open().catch(() => []);
			return { services, initialPath, resumedPages };
		})
		.then(
			({ services, initialPath, resumedPages }) => {
				if (!mounted) return;
				disposeRender();
				disposeRender = render(
					() => (
						<ExtensionApp
							initialPath={initialPath}
							resumedPages={resumedPages}
							services={services}
						/>
					),
					element,
				);
			},
			(error) => {
				if (!mounted) return;
				disposeRender();
				disposeRender = render(
					() => (
						<ExtensionBootstrapNotice
							message={String(error)}
							title="Extension bootstrap failed"
						/>
					),
					element,
				);
			},
		);

	return {
		[Symbol.dispose]() {
			ownership.dispose();
		},
	};
}
