import ChevronRight from "@lucide/solid/icons/chevron-right";
import { createMemo, createSignal, Show } from "solid-js";
import { useI18n } from "../../i18n";

/** The raw record behind a row, closed until asked for; nothing when empty. */
export function RecordDetails(props: { value: Record<string, unknown> }) {
	const { t } = useI18n();
	const [open, setOpen] = createSignal(false);
	const hasKeys = createMemo(() => {
		const value = props.value;
		if (!value) {
			return false;
		}
		for (const key in value) {
			if (Object.hasOwn(value, key)) {
				return true;
			}
		}
		return false;
	});
	const text = createMemo(() =>
		open() && hasKeys() ? JSON.stringify(props.value, null, 2) : null,
	);

	return (
		<Show when={hasKeys()}>
			<details
				class="group mt-1.5"
				onToggle={(event) => setOpen(event.currentTarget.open)}
			>
				<summary class="-ml-1 flex w-fit list-none items-center gap-1 rounded-field px-1 text-[0.8125rem]">
					<ChevronRight
						aria-hidden="true"
						class="muted size-3.5 transition-transform duration-150 group-open:rotate-90"
					/>
					{t("common.details")}
				</summary>
				<Show when={text()}>
					{(json) => (
						<pre class="mt-2 whitespace-pre-wrap break-all rounded-field bg-surface-subtle p-3 font-mono text-xs">
							{json()}
						</pre>
					)}
				</Show>
			</details>
		</Show>
	);
}
