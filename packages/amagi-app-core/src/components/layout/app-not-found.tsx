import {
	type AnyRoute,
	type AnySchema,
	Link,
	type ParsedLocation,
	redirect,
} from "@tanstack/solid-router";
import { useI18n } from "../../i18n";
import { EmptyState } from "../ui/empty-state";
import { Page } from "../ui/page";

export function guardRouteIndexAsNotFound(
	this: AnyRoute,
	{ location }: { location: ParsedLocation<AnySchema> },
) {
	if (location.pathname.replace(/\/+$/, "") === this.id) {
		throw redirect({
			href: "/404",
			replace: true,
			reloadDocument: true,
		});
	}
}

export function AppNotFoundComponent() {
	const { t } = useI18n();
	return (
		<Page title={t("shell.pageNotFound")}>
			<EmptyState
				actions={
					<Link class="btn btn-sm" to="/">
						{t("shell.goToTheStartPage")}
					</Link>
				}
				title={t("shell.thereNothingAtAddress")}
			>
				{t("shell.linkMayOutDateOr")}
			</EmptyState>
		</Page>
	);
}
