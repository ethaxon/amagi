import type { AppCoreCapturedPage } from "@ethaxon/amagi-app-core/capture";
export const TAKE_CAPTURE = "amagi.capture.take";

// The worker imports this module before polyfills so a click can open Firefox's popup synchronously.
export function beginMenuCapture({
	info,
	tab,
	action,
}: {
	info: ContextMenuClick;
	tab?: ContextMenuTab;
	action?: { openPopup?: () => Promise<void> };
}) {
	const page = capturedPage(info, tab);
	return page ? { page, popupOpened: openPopup(action) } : null;
}
export type MenuCapture = NonNullable<ReturnType<typeof beginMenuCapture>>;

export const ContextMenuId = {
	Page: "amagi.capture.page",
	Link: "amagi.capture.link",
} as const;

export type ContextMenuId = (typeof ContextMenuId)[keyof typeof ContextMenuId];

export interface ContextMenuClick {
	menuItemId: string | number;
	pageUrl?: string;
	linkUrl?: string;
	/** Firefox only. */
	linkText?: string;
}

export interface ContextMenuTab {
	title?: string;
	url?: string;
}

export function isWebUrl(url: string | undefined): url is string {
	return (
		url !== undefined &&
		URL.canParse(url) &&
		/^https?:$/.test(new URL(url).protocol)
	);
}

async function openPopup(
	action: { openPopup?: () => Promise<void> } | undefined,
): Promise<boolean> {
	if (!action?.openPopup) {
		return false;
	}
	try {
		await action.openPopup();
		return true;
	} catch {
		return false;
	}
}

function capturedPage(
	info: ContextMenuClick,
	tab: ContextMenuTab | undefined,
): AppCoreCapturedPage | null {
	switch (info.menuItemId) {
		case ContextMenuId.Page: {
			const url = tab?.url ?? info.pageUrl;
			return isWebUrl(url) ? { url, title: tab?.title?.trim() ?? "" } : null;
		}
		case ContextMenuId.Link:
			return isWebUrl(info.linkUrl)
				? { url: info.linkUrl, title: info.linkText?.trim() ?? "" }
				: null;
		default:
			return null;
	}
}
