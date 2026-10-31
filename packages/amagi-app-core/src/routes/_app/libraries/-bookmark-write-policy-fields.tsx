import { createMemo, For, Show } from "solid-js";
import { DocumentFormat } from "../../../bookmarks/codec";
import {
	type BookmarkWritePolicy,
	type BookmarkWritePreferences,
	BookmarkWriteTarget,
	bookmarkImportBehavior,
	defaultWritePolicy,
} from "../../../bookmarks/write-policy";
import { CheckboxField, Field } from "../../../components/ui/field";
import { type SimpleMessageKey, useI18n } from "../../../i18n";

const labels = {
	protectFolders: "transfer.protectFolders",
	lockRoot: "transfer.lockRoot",
	skipSeparators: "transfer.omitSeparators",
	projectUrls: "transfer.projectUrls",
} as const satisfies Record<keyof BookmarkWritePreferences, SimpleMessageKey>;

export function BookmarkWritePolicyFields(props: {
	policy: BookmarkWritePolicy;
	outputFormat: DocumentFormat;
	disabled: boolean;
	onChange: (policy: BookmarkWritePolicy) => void;
}) {
	const { t } = useI18n();
	const importBehavior = createMemo(() =>
		bookmarkImportBehavior(props.policy.target),
	);
	const options = createMemo(() =>
		(Object.keys(labels) as (keyof BookmarkWritePreferences)[]).filter(
			(key) => key !== "projectUrls" || importBehavior().projectsUrls,
		),
	);
	return (
		<fieldset class="control-stack" disabled={props.disabled}>
			<Field label={t("transfer.target")} for="bookmark-target">
				<select
					id="bookmark-target"
					class="select w-full"
					value={props.policy.target}
					disabled={props.disabled}
					onChange={(event) => {
						const target = Object.values(BookmarkWriteTarget).find(
							(value) => value === event.currentTarget.value,
						);
						if (target) props.onChange(defaultWritePolicy(target));
					}}
				>
					<option value={BookmarkWriteTarget.Generic}>
						{t("transfer.generic")}
					</option>
					<option value={BookmarkWriteTarget.Chrome}>Google Chrome</option>
					<option value={BookmarkWriteTarget.Edge}>Microsoft Edge</option>
					<option value={BookmarkWriteTarget.Firefox}>Firefox</option>
					<option value={BookmarkWriteTarget.Safari}>Safari</option>
					<option value={BookmarkWriteTarget.Custom}>
						{t("transfer.customTemplate")}
					</option>
				</select>
			</Field>
			<Show when={props.policy.target !== BookmarkWriteTarget.Generic}>
				<For each={options()}>
					{(key) => (
						<CheckboxField
							label={t(labels[key])}
							checked={props.policy.preferences[key]}
							onChange={(checked) =>
								props.onChange({
									...props.policy,
									preferences: { ...props.policy.preferences, [key]: checked },
								})
							}
						/>
					)}
				</For>
				<Show when={props.policy.preferences.skipSeparators}>
					<p class="muted text-sm">{t("transfer.skipSeparators")}</p>
				</Show>
				<Show
					when={
						props.outputFormat === DocumentFormat.NetscapeHtml &&
						importBehavior().mayAppend
					}
				>
					<p class="text-warning text-sm" role="status">
						{t("transfer.appendWarning")}
					</p>
				</Show>
			</Show>
		</fieldset>
	);
}
