import { OptionsApp } from "./options";
import { ExtensionProviders } from "./providers";

export function SidePanelApp() {
	return (
		<ExtensionProviders>
			<OptionsApp activeRouteId="settings" onNavigate={() => undefined} />
		</ExtensionProviders>
	);
}
