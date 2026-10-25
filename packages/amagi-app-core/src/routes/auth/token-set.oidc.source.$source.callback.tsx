import { createFileRoute, redirect } from "@tanstack/solid-router";
import { resolveAuthCallbackRedirect } from "../../auth/guards";
import { BootScreen } from "../../components/layout/boot-screen";
import { useI18n } from "../../i18n";

export const Route = createFileRoute(
	"/auth/token-set/oidc/source/$source/callback",
)({
	component: AuthCallbackPendingRoute,
	async beforeLoad({ context }) {
		throw redirect({
			to: await resolveAuthCallbackRedirect(context.services),
			replace: true,
		});
	},
});

function AuthCallbackPendingRoute() {
	const { t } = useI18n();
	return <BootScreen title={t("welcome.completingSignIn")} />;
}
