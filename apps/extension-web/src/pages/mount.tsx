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
	const hasStaticSkeleton =
		surface === "popup" &&
		element.querySelector(".popup-boot-skeleton") !== null;
	// Keep the zero-JS HTML skeleton in place for popup until the container is
	// ready; mount BootScreen immediately for other surfaces.
	let disposeRender: () => void = hasStaticSkeleton
		? () => undefined
		: render(() => <BootScreen title="Opening Amagi" />, element);
	ownership.defer(() => {
		disposeRender();
	});

	void container.ready
		.then(
			async (services) =>
				[
					services,
					await resolveExtensionInitialPath(surface, services.storageService),
				] as const,
		)
		.then(
			([services, initialPath]) => {
				if (!mounted) return;
				disposeRender();
				if (hasStaticSkeleton) {
					element.replaceChildren();
				}
				disposeRender = render(
					() => (
						<ExtensionApp
							initialPath={initialPath}
							services={services}
							surface={surface}
						/>
					),
					element,
				);
			},
			(error) => {
				if (!mounted) return;
				disposeRender();
				if (hasStaticSkeleton) {
					element.replaceChildren();
				}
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
