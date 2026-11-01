import { Show } from "solid-js";
import { useAppServices } from "../app";
import { Dialog } from "../components/ui/dialog";
import { useI18n } from "../i18n";
import { useObservable } from "../rxjs/use-observable";
import { CaptureForm } from "./form";

export function CaptureDialog() {
	const { t } = useI18n();
	const { capture, apiClient } = useAppServices();
	const task = useObservable(capture.activeTask$);
	return (
		<Show when={apiClient() && task()}>
			{(current) => (
				<Show keyed when={current().id}>
					{(id) => {
						const discard = () => capture.discard({ id });
						return (
							<Dialog title={t("common.capture")} open onClose={discard}>
								<CaptureForm
									draft={current().draft}
									onChange={(changes) => capture.update({ id, changes })}
									onSave={(target) => capture.save({ id, target })}
									onDismiss={discard}
								/>
							</Dialog>
						);
					}}
				</Show>
			)}
		</Show>
	);
}
