import type { JSX } from "@solidjs/web";
import { useMutation, useQueryClient } from "@tanstack/solid-query";
import { createFileRoute, useNavigate } from "@tanstack/solid-router";
import { createMemo, Match, Show, Switch } from "solid-js";
import { toast } from "solid-sonner";
import type { SyncProfileDetailView } from "../../../api-client";
import {
	apiAuditEventsQueryKey,
	apiSpokesQueryKey,
	SyncProfileMode,
} from "../../../api-client";
import { useAppServices } from "../../../app";
import { useI18n } from "../../../i18n";
import {
	SYNC_PROFILE_MUTATION_KEY,
	useSyncProfileMutation,
	useSyncProfiles,
} from "../-sync/profile-queries";
import { ProfileRules } from "../-sync/profile-rules";
import { ProfileSettings } from "../-sync/profile-settings";
import { ProfileTargets } from "../-sync/profile-targets";
import { ProjectionSimulator } from "../-sync/projection-simulator";
import { describeMode } from "../-sync/sync-labels";

export const Route = createFileRoute("/_app/sync/$profileId")({
	staticData: { resume: true },
	component: SyncProfileRoute,
});

function SyncProfileRoute() {
	const { t } = useI18n();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const {
		apiClient: client,
		apiBaseUrl,
		selectedAuthSource,
	} = useAppServices();
	const params = Route.useParams();
	const { query, queryKey, profiles } = useSyncProfiles();
	const mutation = useSyncProfileMutation();

	const connectionOptions = createMemo(() => ({
		apiBaseUrl: apiBaseUrl(),
		selectedAuthSource: selectedAuthSource(),
	}));
	const selectedProfile = createMemo(
		() =>
			profiles().find((profile) => profile.id === params().profileId) ?? null,
	);

	const deleteProfileMutation = useMutation(() => ({
		mutationKey: SYNC_PROFILE_MUTATION_KEY,
		mutationFn: async (profileId: string) => {
			const activeClient = client();
			if (!activeClient) {
				throw new Error("API client is unavailable");
			}
			return activeClient.deleteSyncProfile(profileId);
		},
	}));
	const deleteProfile = async (profileId: string) => {
		const name = profiles().find((profile) => profile.id === profileId)?.name;
		await deleteProfileMutation.mutate(profileId);
		await queryClient.cancelQueries({ queryKey: queryKey() });
		queryClient.setQueryData<SyncProfileDetailView[]>(queryKey(), (current) =>
			current?.filter((profile) => profile.id !== profileId),
		);
		toast.success(
			name
				? t("sync.deletedSyncProfileName", { name })
				: t("sync.syncProfileDeleted"),
		);
		for (const queryKey of [
			apiSpokesQueryKey(connectionOptions()),
			apiAuditEventsQueryKey(connectionOptions()),
		]) {
			void queryClient.invalidateQueries({ queryKey });
		}
		await navigate({ replace: true, to: "/sync" });
	};

	const busy = () => mutation.isPending || deleteProfileMutation.isPending;
	const succeeds = (change: Promise<unknown>) =>
		change.then(
			() => true,
			() => false,
		);

	return (
		<Switch>
			<Match when={selectedProfile()}>
				{(profile) => (
					<div class="profile-grid page-gutter @min-[40rem]/page:pl-1">
						<ProfileSection
							description={describeMode(profile(), t)}
							title={t("sync.profile")}
						>
							<ProfileSettings
								busy={busy()}
								lastEnabledManual={
									isEnabledManual(profile()) &&
									profiles().filter(isEnabledManual).length === 1
								}
								onDelete={deleteProfile}
								onSave={(input) =>
									mutation.mutate({
										kind: "update-profile",
										profileId: profile().id,
										input,
									})
								}
								profile={profile()}
							/>
						</ProfileSection>
						<ProfileSection
							description={t("sync.profileTargetHint")}
							title={t("sync.targets")}
						>
							<ProfileTargets
								busy={busy()}
								onAdd={(input) =>
									succeeds(
										mutation.mutate({
											kind: "create-target",
											profileId: profile().id,
											input,
										}),
									)
								}
								onRemove={(targetId) =>
									mutation.mutate({
										kind: "delete-target",
										profileId: profile().id,
										targetId,
									})
								}
								profile={profile()}
							/>
						</ProfileSection>
						<ProfileSection
							description={t("sync.checkedOrderLowestFirstLast")}
							title={t("sync.rules")}
							wide
						>
							<ProfileRules
								busy={busy()}
								onAdd={(input) =>
									succeeds(
										mutation.mutate({
											kind: "create-rule",
											profileId: profile().id,
											input,
										}),
									)
								}
								onDelete={(ruleId) =>
									mutation.mutate({
										kind: "delete-rule",
										profileId: profile().id,
										ruleId,
									})
								}
								onSave={(ruleId, input) =>
									mutation.mutate({
										kind: "update-rule",
										profileId: profile().id,
										ruleId,
										input,
									})
								}
								profile={profile()}
							/>
						</ProfileSection>
						<ProfileSection
							wide
							description={t("sync.showsWhereEveryItemLibrary")}
							title={t("sync.simulateProjection")}
						>
							<ProjectionSimulator profile={profile()} />
						</ProfileSection>
					</div>
				)}
			</Match>
			<Match when={query.isSuccess && !query.isFetching}>
				<p class="page-gutter" role="alert">
					{t("shell.pageNotFound")}
				</p>
			</Match>
		</Switch>
	);
}

function isEnabledManual(profile: SyncProfileDetailView): boolean {
	return profile.enabled && profile.mode === SyncProfileMode.Manual;
}

function ProfileSection(props: {
	title: string;
	description?: string;
	/** Takes the full row where the profile's sections share one. */
	wide?: boolean;
	children?: JSX.Element;
}) {
	return (
		<section
			class="surface panel-padding"
			data-wide={props.wide ? "" : undefined}
		>
			<h3 class="section-title">{props.title}</h3>
			<Show when={props.description}>
				<p class="caption">{props.description}</p>
			</Show>
			<div class="mt-4">{props.children}</div>
		</section>
	);
}
