import type { InjectionToken } from "injection-js";
import { InjectionToken as InjectionTokenCtor } from "injection-js";
import { useMemo } from "react";
import { useAppCoreInjection } from "./injector";
import { useAppCoreClientRuntimeSnapshot } from "./runtime";

export interface AppCoreLibraryView {
	id: string;
	kind: string;
	name: string;
	currentRevisionClock: number;
	createdAt: string;
	updatedAt: string;
}

export type AppCoreBookmarkNodeType = "folder" | "bookmark" | "separator";

export interface AppCoreBookmarkNodeView {
	id: string;
	libraryId: string;
	parentId: string | null;
	nodeType: AppCoreBookmarkNodeType;
	title: string;
	url: string | null;
	urlNormalized: string | null;
	sortKey: string;
	isDeleted: boolean;
	createdAt: string;
	updatedAt: string;
}

export interface AppCoreLibraryTreeView {
	library: AppCoreLibraryView;
	nodes: AppCoreBookmarkNodeView[];
}

export interface AppCoreCreateLibraryInput {
	name: string;
	kind: "normal";
}

export const AppCoreSyncProfileMode = {
	Manual: "manual",
} as const;

export type AppCoreSyncProfileMode =
	(typeof AppCoreSyncProfileMode)[keyof typeof AppCoreSyncProfileMode];

export const AppCoreDefaultDirection = {
	Pull: "pull",
	Push: "push",
	Bidirectional: "bidirectional",
} as const;

export type AppCoreDefaultDirection =
	(typeof AppCoreDefaultDirection)[keyof typeof AppCoreDefaultDirection];

export const AppCoreConflictPolicy = {
	Manual: "manual",
} as const;

export type AppCoreConflictPolicy =
	(typeof AppCoreConflictPolicy)[keyof typeof AppCoreConflictPolicy];

export const AppCoreRuleAction = {
	Include: "include",
	Exclude: "exclude",
	Readonly: "readonly",
} as const;

export type AppCoreRuleAction =
	(typeof AppCoreRuleAction)[keyof typeof AppCoreRuleAction];

export const AppCoreRuleMatcherType = {
	LibraryKind: "library_kind",
	FolderId: "folder_id",
	FolderPath: "folder_path",
	Tag: "tag",
} as const;

export type AppCoreRuleMatcherType =
	(typeof AppCoreRuleMatcherType)[keyof typeof AppCoreRuleMatcherType];

export interface AppCoreSyncProfileRuleView {
	id: string;
	ruleOrder: number;
	action: AppCoreRuleAction;
	matcherType: AppCoreRuleMatcherType;
	matcherValue: string;
	options: Record<string, unknown>;
}

export interface AppCoreSyncProfileTargetView {
	id: string;
	platform: string | null;
	deviceType: string | null;
	deviceId: string | null;
	browserFamily: string | null;
	browserClientId: string | null;
}

export interface AppCoreSyncProfileDetailView {
	id: string;
	name: string;
	mode: AppCoreSyncProfileMode;
	defaultDirection: AppCoreDefaultDirection;
	conflictPolicy: AppCoreConflictPolicy;
	enabled: boolean;
	rules: AppCoreSyncProfileRuleView[];
	targets: AppCoreSyncProfileTargetView[];
}

export interface AppCoreCreateSyncProfileInput {
	name: string;
	mode: AppCoreSyncProfileMode;
	defaultDirection: AppCoreDefaultDirection;
	conflictPolicy: AppCoreConflictPolicy;
}

export interface AppCoreUpdateSyncProfileInput {
	name?: string;
	enabled?: boolean;
	defaultDirection?: AppCoreDefaultDirection;
	conflictPolicy?: AppCoreConflictPolicy;
}

export interface AppCoreCreateSyncProfileTargetInput {
	platform?: string;
	deviceType?: string;
	deviceId?: string;
	browserFamily?: string;
	browserClientId?: string;
}

export interface AppCoreCreateSyncProfileRuleInput {
	ruleOrder: number;
	action: AppCoreRuleAction;
	matcherType: AppCoreRuleMatcherType;
	matcherValue: string;
	options?: Record<string, unknown>;
}

export interface AppCoreUpdateSyncProfileRuleInput {
	ruleOrder?: number;
	action?: AppCoreRuleAction;
	matcherType?: AppCoreRuleMatcherType;
	matcherValue?: string;
	options?: Record<string, unknown>;
}

export interface AppCoreCreateNodeInput {
	parentId: string;
	nodeType: AppCoreBookmarkNodeType;
	title: string;
	url?: string;
	sortKey?: string;
}

export interface AppCoreUpdateNodeInput {
	title?: string;
	url?: string;
	sortKey?: string;
}

export interface AppCoreMoveNodeInput {
	parentId: string;
	sortKey?: string;
}

export interface AppCoreDashboardClient {
	listLibraries(): Promise<AppCoreLibraryView[]>;
	listSyncProfiles(): Promise<AppCoreSyncProfileDetailView[]>;
	createLibrary(
		input: AppCoreCreateLibraryInput,
	): Promise<AppCoreLibraryTreeView>;
	createSyncProfile(
		input: AppCoreCreateSyncProfileInput,
	): Promise<AppCoreSyncProfileDetailView>;
	getLibraryTree(libraryId: string): Promise<AppCoreLibraryTreeView>;
	updateSyncProfile(options: {
		profileId: string;
		input: AppCoreUpdateSyncProfileInput;
	}): Promise<AppCoreSyncProfileDetailView>;
	createNode(options: {
		libraryId: string;
		input: AppCoreCreateNodeInput;
	}): Promise<AppCoreBookmarkNodeView>;
	createSyncProfileTarget(options: {
		profileId: string;
		input: AppCoreCreateSyncProfileTargetInput;
	}): Promise<AppCoreSyncProfileDetailView>;
	deleteSyncProfileTarget(options: {
		profileId: string;
		targetId: string;
	}): Promise<AppCoreSyncProfileDetailView>;
	createSyncProfileRule(options: {
		profileId: string;
		input: AppCoreCreateSyncProfileRuleInput;
	}): Promise<AppCoreSyncProfileDetailView>;
	updateSyncProfileRule(options: {
		profileId: string;
		ruleId: string;
		input: AppCoreUpdateSyncProfileRuleInput;
	}): Promise<AppCoreSyncProfileDetailView>;
	deleteSyncProfileRule(options: {
		profileId: string;
		ruleId: string;
	}): Promise<AppCoreSyncProfileDetailView>;
	updateNode(options: {
		nodeId: string;
		input: AppCoreUpdateNodeInput;
	}): Promise<AppCoreBookmarkNodeView>;
	moveNode(options: {
		nodeId: string;
		input: AppCoreMoveNodeInput;
	}): Promise<AppCoreBookmarkNodeView>;
	deleteNode(options: {
		nodeId: string;
		input?: { recursive?: boolean };
	}): Promise<AppCoreBookmarkNodeView>;
	restoreNode(nodeId: string): Promise<AppCoreBookmarkNodeView>;
}

export interface CreateAppCoreDashboardClientOptions {
	apiBaseUrl: string;
	selectedAuthSource: string | null;
	authorizationHeader: string | null;
}

export type AppCoreDashboardClientFactory = (
	options: CreateAppCoreDashboardClientOptions,
) => AppCoreDashboardClient | null;

export const APP_CORE_DASHBOARD_CLIENT_FACTORY: InjectionToken<AppCoreDashboardClientFactory> =
	new InjectionTokenCtor<AppCoreDashboardClientFactory>(
		"APP_CORE_DASHBOARD_CLIENT_FACTORY",
	);

export function useAppCoreDashboardClient(): AppCoreDashboardClient | null {
	const clientFactory = useAppCoreInjection(APP_CORE_DASHBOARD_CLIENT_FACTORY);
	const snapshot = useAppCoreClientRuntimeSnapshot();

	return useMemo(() => {
		const selectedAuthSource = snapshot.currentAuthSelection;
		if (!selectedAuthSource) {
			return null;
		}
		const authorizationHeader =
			snapshot.sessions[selectedAuthSource]?.authorizationHeader ?? null;
		if (!authorizationHeader) {
			return null;
		}
		return clientFactory({
			apiBaseUrl: snapshot.settings.apiBaseUrl,
			selectedAuthSource,
			authorizationHeader,
		});
	}, [
		clientFactory,
		snapshot.currentAuthSelection,
		snapshot.sessions,
		snapshot.settings.apiBaseUrl,
	]);
}

export function dashboardLibrariesQueryKey(options: {
	apiBaseUrl: string;
	selectedAuthSource: string | null;
}) {
	return [
		"app-core",
		"dashboard",
		options.apiBaseUrl,
		options.selectedAuthSource ?? "none",
		"libraries",
	] as const;
}

export function dashboardSyncProfilesQueryKey(options: {
	apiBaseUrl: string;
	selectedAuthSource: string | null;
}) {
	return [
		"app-core",
		"dashboard",
		options.apiBaseUrl,
		options.selectedAuthSource ?? "none",
		"sync-profiles",
	] as const;
}

export function dashboardLibraryTreeQueryKey(
	options: {
		apiBaseUrl: string;
		selectedAuthSource: string | null;
	},
	libraryId: string,
) {
	return [...dashboardLibrariesQueryKey(options), "tree", libraryId] as const;
}
