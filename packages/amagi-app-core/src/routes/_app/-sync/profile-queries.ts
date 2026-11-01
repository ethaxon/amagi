import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query";
import { createMemo } from "solid-js";
import { toast } from "solid-sonner";
import type {
	AppCoreCreateSyncProfileInput,
	AppCoreCreateSyncProfileRuleInput,
	AppCoreCreateSyncProfileTargetInput,
	AppCoreUpdateSyncProfileInput,
	AppCoreUpdateSyncProfileRuleInput,
	ListConnection,
	SyncProfileDetailView,
} from "../../../api-client";
import {
	AppCoreLastOneErrorCode,
	apiErrorCode,
	apiSyncProfilesQueryKey,
} from "../../../api-client";
import { useAppServices } from "../../../app";
import { type Translate, useI18n } from "../../../i18n";
import { LAST_MANUAL_PROFILE_MODE } from "./profile-settings";

/** Marks every change to a profile, wherever on the sync pages it starts. */
export const SYNC_PROFILE_MUTATION_KEY = ["app-core", "sync-profile"] as const;

export function syncProfilesQuery({ client, ...connection }: ListConnection) {
	return {
		queryKey: apiSyncProfilesQueryKey(connection),
		queryFn: async () => {
			if (!client) throw new Error("API client is unavailable");
			return client.listSyncProfiles();
		},
	};
}

export function useSyncProfiles() {
	const {
		apiClient: client,
		apiBaseUrl,
		selectedAuthSource,
	} = useAppServices();
	const queryKey = createMemo(() =>
		apiSyncProfilesQueryKey({
			apiBaseUrl: apiBaseUrl(),
			selectedAuthSource: selectedAuthSource(),
		}),
	);
	const query = useQuery(() => {
		const activeClient = client();
		return {
			...syncProfilesQuery({
				client: activeClient,
				apiBaseUrl: apiBaseUrl(),
				selectedAuthSource: selectedAuthSource(),
			}),
			enabled: activeClient !== null,
		};
	});
	const profiles = createMemo(() =>
		query.isSuccess ? (query.data ?? []) : [],
	);
	return { query, queryKey, profiles };
}

type SyncMutationInput =
	| { kind: "create-profile"; input: AppCoreCreateSyncProfileInput }
	| {
			kind: "update-profile";
			profileId: string;
			input: AppCoreUpdateSyncProfileInput;
	  }
	| {
			kind: "create-target";
			profileId: string;
			input: AppCoreCreateSyncProfileTargetInput;
	  }
	| { kind: "delete-target"; profileId: string; targetId: string }
	| {
			kind: "create-rule";
			profileId: string;
			input: AppCoreCreateSyncProfileRuleInput;
	  }
	| {
			kind: "update-rule";
			profileId: string;
			ruleId: string;
			input: AppCoreUpdateSyncProfileRuleInput;
	  }
	| { kind: "delete-rule"; profileId: string; ruleId: string };

export function useSyncProfileMutation() {
	const { t } = useI18n();
	const { apiClient: client } = useAppServices();
	const queryClient = useQueryClient();
	const { queryKey } = useSyncProfiles();
	return useMutation(() => ({
		mutationKey: SYNC_PROFILE_MUTATION_KEY,
		mutationFn: async (input: SyncMutationInput) => {
			const activeClient = client();
			if (!activeClient) {
				throw new Error("API client is unavailable");
			}
			switch (input.kind) {
				case "create-profile":
					return {
						kind: input.kind,
						profile: await activeClient.createSyncProfile(input.input),
					};
				case "update-profile":
					return {
						kind: input.kind,
						profile: await activeClient.updateSyncProfile({
							profileId: input.profileId,
							input: input.input,
						}),
					};
				case "create-target":
					return {
						kind: input.kind,
						profile: await activeClient.createSyncProfileTarget({
							profileId: input.profileId,
							input: input.input,
						}),
					};
				case "delete-target":
					return {
						kind: input.kind,
						profile: await activeClient.deleteSyncProfileTarget({
							profileId: input.profileId,
							targetId: input.targetId,
						}),
					};
				case "create-rule":
					return {
						kind: input.kind,
						profile: await activeClient.createSyncProfileRule({
							profileId: input.profileId,
							input: input.input,
						}),
					};
				case "update-rule":
					return {
						kind: input.kind,
						profile: await activeClient.updateSyncProfileRule({
							profileId: input.profileId,
							ruleId: input.ruleId,
							input: input.input,
						}),
					};
				case "delete-rule":
					return {
						kind: input.kind,
						profile: await activeClient.deleteSyncProfileRule({
							profileId: input.profileId,
							ruleId: input.ruleId,
						}),
					};
			}
		},
		onSuccess: ({ kind, profile }) => {
			queryClient.setQueryData<SyncProfileDetailView[]>(
				queryKey(),
				(current = []) => upsertSyncProfile(current, profile),
			);
			toast.success(buildMutationMessage(kind, profile, t));
		},
		onError: (error) => {
			toast.error(t("common.theChangeWasNotSaved"), {
				description:
					apiErrorCode(error) === AppCoreLastOneErrorCode.EnabledManualProfile
						? t(LAST_MANUAL_PROFILE_MODE)
						: error instanceof Error
							? error.message
							: String(error),
			});
		},
	}));
}

function upsertSyncProfile(
	current: SyncProfileDetailView[],
	nextProfile: SyncProfileDetailView,
) {
	const byId = new Map(current.map((profile) => [profile.id, profile]));
	byId.set(nextProfile.id, nextProfile);
	return Array.from(byId.values()).sort((left, right) =>
		left.name.localeCompare(right.name),
	);
}

function buildMutationMessage(
	kind:
		| "create-profile"
		| "update-profile"
		| "create-target"
		| "delete-target"
		| "create-rule"
		| "update-rule"
		| "delete-rule",
	profile: SyncProfileDetailView,
	t: Translate,
) {
	switch (kind) {
		case "create-profile":
			return t("sync.createdSyncProfileName", { name: profile.name });
		case "update-profile":
			return t("sync.updatedSyncProfileName", { name: profile.name });
		case "create-target":
			return t("sync.updatedTargetSelectorsForName", { name: profile.name });
		case "delete-target":
			return t("sync.removedATargetFromName", { name: profile.name });
		case "create-rule":
			return t("sync.addedARuleToName", { name: profile.name });
		case "update-rule":
			return t("sync.updatedARuleOnName", { name: profile.name });
		case "delete-rule":
			return t("sync.deletedARuleFromName", { name: profile.name });
	}
}
