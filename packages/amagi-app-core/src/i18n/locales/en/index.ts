import { enAuth } from "./auth";
import { enCapture } from "./capture";
import { enCommon } from "./common";
import { enConflicts } from "./conflicts";
import { enLibraries } from "./libraries";
import { enPalette } from "./palette";
import { enPaletteKeywords } from "./palette-keywords";
import { enPreferences } from "./preferences";
import { enSearch } from "./search";
import { enSettings } from "./settings";
import { enShell } from "./shell";
import { enSpokes } from "./spokes";
import { enSync } from "./sync";
import { enSyncPlan } from "./sync-plan";
import { enTransfer } from "./transfer";
import { enVault } from "./vault";
import { enWelcome } from "./welcome";

export const en = {
	...enAuth,
	...enCapture,
	...enCommon,
	...enConflicts,
	...enSpokes,
	...enLibraries,
	...enPalette,
	...enPaletteKeywords,
	...enPreferences,
	...enSearch,
	...enSettings,
	...enShell,
	...enSync,
	...enSyncPlan,
	...enTransfer,
	...enVault,
	...enWelcome,
} as const;
