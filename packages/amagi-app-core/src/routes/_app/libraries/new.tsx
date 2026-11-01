import LibraryBig from "@lucide/solid/icons/library-big";
import { useMutation, useQueryClient } from "@tanstack/solid-query";
import {
	createFileRoute,
	useNavigate,
	useRouter,
} from "@tanstack/solid-router";
import { toast } from "solid-sonner";
import type { NormalLibrary } from "../../../api-client";
import { apiLibraryTreeQueryKey } from "../../../api-client";
import { useAppServices } from "../../../app";
import { EmptyState } from "../../../components/ui/empty-state";
import { useI18n } from "../../../i18n";
import { CreateLibraryForm } from "./-create-library-form";
import { upsertLibrary, useLibraries } from "./-library-queries";

export const Route = createFileRoute("/_app/libraries/new")({
	staticData: { resume: true },
	component: NewLibraryRoute,
});

function NewLibraryRoute() {
	const { t } = useI18n();
	const { history } = useRouter();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const {
		apiClient: client,
		apiBaseUrl,
		selectedAuthSource,
	} = useAppServices();
	const { queryKey, libraries } = useLibraries();

	const createLibraryMutation = useMutation(() => ({
		mutationFn: async (name: string) => {
			const activeClient = client();
			if (!activeClient) {
				throw new Error("API client is unavailable");
			}
			return activeClient.createLibrary({ kind: "normal", name });
		},
		onSuccess: (created) => {
			queryClient.setQueryData<NormalLibrary[]>(queryKey(), (current = []) =>
				upsertLibrary(current, created.library),
			);
			queryClient.setQueryData(
				apiLibraryTreeQueryKey(
					{
						apiBaseUrl: apiBaseUrl(),
						selectedAuthSource: selectedAuthSource(),
					},
					created.library.id,
				),
				created,
			);
			toast.success(
				t("libraries.createdLibraryName", { name: created.library.name }),
			);
		},
		onError: (error) => {
			toast.error(t("libraries.theLibraryWasNotCreated"), {
				description: error instanceof Error ? error.message : String(error),
			});
		},
	}));

	// Runs outside the mutation's transaction, which holds its writes until
	// every refetch it triggers has landed.
	const createLibrary = (name: string) => {
		createLibraryMutation.mutate(name).then(
			(created) => {
				void navigate({
					params: { libraryId: created.library.id, folderId: undefined },
					replace: true,
					to: "/libraries/$libraryId/{-$folderId}",
				});
			},
			() => undefined,
		);
	};

	return (
		<div class="h-full overflow-y-auto">
			<EmptyState
				icon={<LibraryBig />}
				title={
					libraries().length > 0
						? t("libraries.newLibrary")
						: t("libraries.createYourFirstLibrary")
				}
			>
				<p class="mb-4">{t("libraries.bookmarksLiveLibraryOnServer")}</p>
				<CreateLibraryForm
					busy={createLibraryMutation.isPending}
					onCancel={
						libraries().length > 0
							? () =>
									history.canGoBack()
										? history.back()
										: void navigate({ to: "/libraries" })
							: undefined
					}
					onCreate={createLibrary}
				/>
			</EmptyState>
		</div>
	);
}
