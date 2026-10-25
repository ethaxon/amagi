import {
	createFileRoute,
	Outlet,
	redirect,
	useNavigate,
} from "@tanstack/solid-router";
import { createEffect, onSettled } from "solid-js";
import { toast } from "solid-sonner";
import { useAppServices } from "../../app";
import { requireAuthenticatedRoute } from "../../auth/guards";

import { useI18n } from "../../i18n";
import { NativeResourceProvider } from "../../resource-grants";

export const Route = createFileRoute("/_app")({
	component: AppLayoutRoute,
	async beforeLoad({ context }) {
		const redirectTo = await requireAuthenticatedRoute(context.services);
		if (redirectTo) {
			throw redirect({ to: redirectTo });
		}
	},
});

function AppLayoutRoute() {
	const services = useAppServices();
	const authenticated = services.isAuthenticated;

	const { t } = useI18n();
	const navigate = useNavigate();

	onSettled(() => {
		const subscription = services.auth.sessionExpired$.subscribe(() => {
			toast.warning(t("auth.sessionExpiredTitle"), {
				description: t("auth.sessionExpiredDescription"),
			});
			void navigate({ to: "/welcome", replace: true });
		});
		return () => {
			subscription.unsubscribe();
		};
	});

	createEffect(
		() => authenticated(),
		(isAuth, previousAuth) => {
			if (previousAuth === true && !isAuth) {
				void navigate({ to: "/welcome", replace: true });
			}
		},
	);

	return (
		<NativeResourceProvider>
			<Outlet />
		</NativeResourceProvider>
	);
}
