import ArrowRightLeft from "@lucide/solid/icons/arrow-right-left";
import BookmarkPlus from "@lucide/solid/icons/bookmark-plus";
import DoorOpen from "@lucide/solid/icons/door-open";
import GitCompareArrows from "@lucide/solid/icons/git-compare-arrows";
import LibraryBig from "@lucide/solid/icons/library-big";
import LockKeyhole from "@lucide/solid/icons/lock-keyhole";
import MonitorSmartphone from "@lucide/solid/icons/monitor-smartphone";
import Search from "@lucide/solid/icons/search";
import SlidersHorizontal from "@lucide/solid/icons/sliders-horizontal";
import type { JSX } from "@solidjs/web";
import type { SimpleMessageKey } from "../../i18n";

export const NavigationGroup = {
	/** Guides people who are not signed in yet. */
	Entry: "entry",
	/** Daily work; first in the rail. */
	Work: "work",
	/** Reachable with or without a session. */
	Client: "client",
} as const;

export type NavigationGroup =
	(typeof NavigationGroup)[keyof typeof NavigationGroup];

/** Where an item sits on narrow surfaces, whose tab bar has room for five. */
export const CompactPlacement = {
	Tab: "tab",
	More: "more",
	/** An action in the top strip, one tap away on every page. */
	Strip: "strip",
} as const;

export type CompactPlacement =
	(typeof CompactPlacement)[keyof typeof CompactPlacement];

export type NavigationPath =
	| "/welcome"
	| "/libraries"
	| "/search"
	| "/capture"
	| "/sync"
	| "/conflicts"
	| "/spokes"
	| "/vault"
	| "/client-settings";

export type NavigationIcon = (props: {
	"aria-hidden"?: "true" | "false";
	class?: string;
	size?: string | number;
	strokeWidth?: string | number;
}) => JSX.Element;

export interface NavigationItem {
	label: SimpleMessageKey;
	/** Shorter text for the compact tab bar; `label` stays the accessible name. */
	tabLabel?: SimpleMessageKey;
	to: NavigationPath;
	group: NavigationGroup;
	/** Opens a new run of related places, such as collecting or syncing. */
	startsRun?: boolean;
	/** Defaults to a tab. */
	compact?: CompactPlacement;
	icon: NavigationIcon;
}

export const navigationItems: readonly NavigationItem[] = [
	{
		label: "common.welcome",
		to: "/welcome",
		group: NavigationGroup.Entry,
		icon: DoorOpen,
	},
	{
		label: "common.libraries",
		to: "/libraries",
		group: NavigationGroup.Work,
		icon: LibraryBig,
	},
	{
		label: "common.search",
		to: "/search",
		group: NavigationGroup.Work,
		icon: Search,
	},
	{
		label: "common.capture",
		to: "/capture",
		group: NavigationGroup.Work,
		compact: CompactPlacement.Strip,
		icon: BookmarkPlus,
	},
	{
		label: "common.sync",
		to: "/sync",
		group: NavigationGroup.Work,
		startsRun: true,
		icon: ArrowRightLeft,
	},
	{
		label: "common.conflicts",
		to: "/conflicts",
		group: NavigationGroup.Work,
		compact: CompactPlacement.More,
		icon: GitCompareArrows,
	},
	{
		label: "common.spokes",
		to: "/spokes",
		group: NavigationGroup.Work,
		compact: CompactPlacement.More,
		icon: MonitorSmartphone,
	},
	{
		label: "common.vault",
		to: "/vault",
		group: NavigationGroup.Work,
		startsRun: true,
		compact: CompactPlacement.More,
		icon: LockKeyhole,
	},
	{
		label: "common.clientSettings",
		tabLabel: "shell.settings",
		to: "/client-settings",
		group: NavigationGroup.Client,
		icon: SlidersHorizontal,
	},
];

export function visibleNavigation(authenticated: boolean): NavigationItem[] {
	return navigationItems.filter((item) => {
		switch (item.group) {
			case NavigationGroup.Entry:
				return !authenticated;
			case NavigationGroup.Client:
				return true;
			default:
				return authenticated;
		}
	});
}
