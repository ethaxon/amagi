import { render } from "@solidjs/web";
import {
	createExtensionContainer,
	ExtensionApp,
	ExtensionBootstrapNotice,
	type ExtensionSurface,
} from "./providers";

export function mountExtension(
	element: HTMLElement,
	surface: ExtensionSurface,
) {
	const container = createExtensionContainer(surface);
	let mounted = true;
	let disposeRender: (() => void) | null = null;

	void container.ready.then(
		(services) => {
			if (!mounted) return;
			disposeRender = render(
				() => <ExtensionApp services={services} surface={surface} />,
				element,
			);
		},
		(error) => {
			if (!mounted) return;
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

	return () => {
		mounted = false;
		disposeRender?.();
		void container.dispose();
	};
}
