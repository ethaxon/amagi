import Star from "@lucide/solid/icons/star";
import { createMemo, Show } from "solid-js";
import type { AppCoreBookmarkNodeView } from "../../../api-client";
import { useI18n } from "../../../i18n";

const VISIBLE_TAGS = 3;

export function StarMark(props: { node: AppCoreBookmarkNodeView }) {
	const { t } = useI18n();
	return (
		<Show when={props.node.meta?.starred}>
			<span class="star-mark">
				<Star aria-hidden="true" />
				<span class="sr-only">{t("common.starred")}</span>
			</span>
		</Show>
	);
}

/** The first few tags as plain text, so a tagged row reads no louder than its neighbours. */
export function TagLine(props: {
	node: AppCoreBookmarkNodeView;
	class?: string;
}) {
	const { t } = useI18n();
	const tags = createMemo(() => props.node.meta?.tags ?? []);

	return (
		<Show when={tags().length > 0}>
			<span
				class={["muted truncate text-xs", props.class]}
				title={tags().join(", ")}
			>
				<span class="sr-only">{t("libraries.tags")} </span>
				{tags().slice(0, VISIBLE_TAGS).join(", ")}
				<Show when={tags().length > VISIBLE_TAGS}>
					{` +${tags().length - VISIBLE_TAGS}`}
				</Show>
			</span>
		</Show>
	);
}
