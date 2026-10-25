import {
	ClientLocale,
	type SupportedLocale,
} from "@ethaxon/amagi-app-core/i18n/locale";
import { ContextMenuId } from "../capture/menu-click";

/** The background worker loads only the native menu labels. */
export const contextMenuTitles = {
	[ClientLocale.En]: {
		[ContextMenuId.Page]: "Save page to Amagi",
		[ContextMenuId.Link]: "Save link to Amagi",
	},
	[ClientLocale.ZhCn]: {
		[ContextMenuId.Page]: "保存页面到 Amagi",
		[ContextMenuId.Link]: "保存链接到 Amagi",
	},
} as const satisfies Record<SupportedLocale, Record<ContextMenuId, string>>;
