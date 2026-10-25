import { Show } from "solid-js";
import { useI18n } from "../../i18n";

/** A server time in the reader's locale; `fallback` stands in for no time. */
export function Timestamp(props: { value: string | null; fallback: string }) {
	const { formatDateTime } = useI18n();
	return (
		<Show fallback={props.fallback} when={props.value}>
			{(value) => (
				<time class="whitespace-nowrap tabular-nums" datetime={value()}>
					{formatDateTime(value())}
				</time>
			)}
		</Show>
	);
}
