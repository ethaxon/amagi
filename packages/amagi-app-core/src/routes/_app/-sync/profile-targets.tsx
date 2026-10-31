import MonitorSmartphone from "@lucide/solid/icons/monitor-smartphone";
import Plus from "@lucide/solid/icons/plus";
import { createMemo, createSignal, For, Show } from "solid-js";
import type {
	AppCoreCreateSyncProfileTargetInput,
	SyncProfileDetailView,
	SyncProfileTargetView,
} from "../../../api-client";
import { ConfirmDialog, Dialog } from "../../../components/ui/dialog";
import { Field } from "../../../components/ui/field";
import { IconTile } from "../../../components/ui/icon-tile";
import { type SimpleMessageKey, useI18n } from "../../../i18n";
import { describeTarget } from "./sync-labels";

type TargetKey = keyof AppCoreCreateSyncProfileTargetInput;

const targetFields: ReadonlyArray<{
	key: TargetKey;
	label: SimpleMessageKey;
	example: string;
}> = [
	{ key: "browserFamily", label: "sync.browser", example: "chrome" },
	{ key: "platform", label: "sync.platform", example: "macos" },
	{ key: "spokeType", label: "sync.spokeType", example: "desktop" },
	{ key: "spokeId", label: "sync.spokeIdLabel", example: "" },
	{ key: "peerId", label: "sync.peerIdLabel", example: "" },
];

export function ProfileTargets(props: {
	profile: SyncProfileDetailView;
	busy: boolean;
	onAdd: (input: AppCoreCreateSyncProfileTargetInput) => Promise<boolean>;
	onRemove: (targetId: string) => void;
}) {
	const { t } = useI18n();
	const [adding, setAdding] = createSignal(false);
	const [draft, setDraft] = createSignal<AppCoreCreateSyncProfileTargetInput>(
		{},
	);
	const [removing, setRemoving] = createSignal<SyncProfileTargetView | null>(
		null,
	);

	const isEmpty = createMemo(() =>
		Object.values(draft()).every((value) => !value?.trim()),
	);

	return (
		<>
			<ul>
				<For
					each={props.profile.targets}
					fallback={
						<li class="muted pb-3">{t("sync.noTargetsYetWithoutOne")}</li>
					}
					keyed={(target) => target.id}
				>
					{(target) => (
						<li class="flex min-h-(--row-height) items-center gap-3 py-0.5 last:mb-3">
							<IconTile size="sm">
								<MonitorSmartphone />
							</IconTile>
							<span class="min-w-0 flex-1 break-words">
								{describeTarget(target(), t)}
							</span>
							<button
								class="btn btn-ghost btn-sm"
								disabled={props.busy}
								onClick={() => setRemoving({ ...target() })}
								type="button"
							>
								{t("common.remove")}
							</button>
						</li>
					)}
				</For>
			</ul>
			<button
				class="btn btn-sm"
				onClick={() => {
					setDraft({});
					setAdding(true);
				}}
				type="button"
			>
				<Plus aria-hidden="true" class="size-4" />
				{t("sync.addTarget")}
			</button>
			<Dialog
				onClose={() => setAdding(false)}
				open={adding()}
				title={t("sync.addTarget")}
			>
				<form
					class="control-stack"
					onSubmit={async (event) => {
						event.preventDefault();
						const input = Object.fromEntries(
							Object.entries(draft())
								.map(([key, value]) => [key, value?.trim()])
								.filter(([, value]) => value),
						) as AppCoreCreateSyncProfileTargetInput;
						if (await props.onAdd(input)) {
							setAdding(false);
						}
					}}
				>
					<p class="muted">{t("sync.targetMatchHint")}</p>
					<For each={targetFields}>
						{(field) => (
							<Field for={`sync-target-${field.key}`} label={t(field.label)}>
								<input
									autocapitalize="none"
									autocomplete="off"
									class="input input-sm w-full"
									id={`sync-target-${field.key}`}
									onInput={(event) => {
										const value = event.currentTarget.value;
										setDraft((current) => ({ ...current, [field.key]: value }));
									}}
									placeholder={field.example}
									spellcheck="false"
									type="text"
									value={draft()[field.key] ?? ""}
								/>
							</Field>
						)}
					</For>
					<div class="action-group justify-end">
						<button
							class="btn btn-sm"
							onClick={() => setAdding(false)}
							type="button"
						>
							{t("common.cancel")}
						</button>
						<button
							class="btn btn-primary btn-sm"
							disabled={props.busy || isEmpty()}
							type="submit"
						>
							{t("sync.addTarget")}
						</button>
					</div>
				</form>
			</Dialog>
			<ConfirmDialog
				confirmLabel={t("sync.removeTarget")}
				destructive
				onCancel={() => setRemoving(null)}
				onConfirm={() => {
					const target = removing();
					setRemoving(null);
					if (target) {
						props.onRemove(target.id);
					}
				}}
				open={removing() !== null}
				title={t("sync.removeThisTarget")}
			>
				<Show when={removing()}>
					{(target) => (
						<>{t("sync.target", { target: describeTarget(target(), t) })}</>
					)}
				</Show>
			</ConfirmDialog>
		</>
	);
}
