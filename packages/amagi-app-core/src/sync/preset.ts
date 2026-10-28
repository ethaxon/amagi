import { type } from "arktype";
import { LocalNodeType } from "./protocol";

export const SyncDirection = {
	Bidirectional: "bidirectional",
	Pull: "pull",
	Push: "push",
} as const;

export type SyncDirection = (typeof SyncDirection)[keyof typeof SyncDirection];

export const syncBindingRefSchema = type({
	id: "string",
	libraryId: "string",
	profileId: "string | null",
	remoteSubtreeRootId: "string",
	localAnchorExternalId: "string",
});
export type SyncBindingRef = typeof syncBindingRefSchema.infer;
export const syncSelectionSchema = type({
	"excludeNodeTypes?": type.enumerated(...Object.values(LocalNodeType)).array(),
	excludePaths: "string[]",
	excludeTitles: "string[]",
	replaceDestination: "boolean",
});
export type SyncSelection = typeof syncSelectionSchema.infer;
export const syncDirectionSchema = type.enumerated(
	...Object.values(SyncDirection),
);
export const syncPresetSchema = type({
	binding: syncBindingRefSchema,
	directionOverride: syncDirectionSchema,
	selection: syncSelectionSchema,
});
export type SyncPreset = typeof syncPresetSchema.infer;

export function parseSyncSelection(options: {
	direction: SyncDirection;
	paths: string;
	titles: string;
	replace: boolean;
}): SyncSelection {
	const lines = (value: string) =>
		value
			.split(/\r?\n|,/u)
			.map((entry) => entry.trim())
			.filter(Boolean);
	return {
		excludePaths: lines(options.paths),
		excludeTitles: lines(options.titles),
		replaceDestination:
			options.direction !== SyncDirection.Bidirectional && options.replace,
	};
}
