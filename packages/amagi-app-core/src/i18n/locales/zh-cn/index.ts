import type { MessageKey } from "../../catalog";
import { zhCnAuth } from "./auth";
import { zhCnCapture } from "./capture";
import { zhCnCommon } from "./common";
import { zhCnConflicts } from "./conflicts";
import { zhCnLibraries } from "./libraries";
import { zhCnPalette } from "./palette";
import { zhCnPaletteKeywords } from "./palette-keywords";
import { zhCnPreferences } from "./preferences";
import { zhCnSearch } from "./search";
import { zhCnSettings } from "./settings";
import { zhCnShell } from "./shell";
import { zhCnSpokes } from "./spokes";
import { zhCnSync } from "./sync";
import { zhCnSyncPlan } from "./sync-plan";
import { zhCnTransfer } from "./transfer";
import { zhCnVault } from "./vault";
import { zhCnWelcome } from "./welcome";

export const zhCn: Readonly<Record<MessageKey, string>> = {
	...zhCnAuth,
	...zhCnCapture,
	...zhCnCommon,
	...zhCnConflicts,
	...zhCnSpokes,
	...zhCnLibraries,
	...zhCnPalette,
	...zhCnPaletteKeywords,
	...zhCnPreferences,
	...zhCnSearch,
	...zhCnSettings,
	...zhCnShell,
	...zhCnSync,
	...zhCnSyncPlan,
	...zhCnTransfer,
	...zhCnVault,
	...zhCnWelcome,
};
