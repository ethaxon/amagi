import RefreshCw from "@lucide/solid/icons/refresh-cw";
import { useI18n } from "../../i18n";

export function ReloadButton(props: { busy: boolean; onReload: () => void }) {
	const { t } = useI18n();
	return (
		<button
			aria-label={t("common.reload")}
			class="btn btn-ghost btn-square btn-sm"
			disabled={props.busy}
			onClick={() => props.onReload()}
			title={t("common.reload")}
			type="button"
		>
			{/* The class sits outside the icon: changing an icon's props rebuilds its SVG. */}
			<span class={{ "animate-spin": props.busy }}>
				<RefreshCw aria-hidden="true" class="size-4" />
			</span>
		</button>
	);
}
