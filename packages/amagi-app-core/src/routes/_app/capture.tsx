import { createFileRoute, useNavigate } from "@tanstack/solid-router";
import { type } from "arktype";
import { isEqual } from "es-toolkit/predicate";
import { createMemo, createSignal } from "solid-js";
import { useAppServices } from "../../app";
import { draftFromShare, emptyCaptureDraft } from "../../capture/draft";
import { CaptureForm } from "../../capture/form";
import { Page } from "../../components/ui/page";
import { useI18n } from "../../i18n";

// The router reads shared text that looks like JSON as a value of that type.
const sharedText = type("unknown").pipe((value) =>
	value === undefined || typeof value === "string"
		? value
		: JSON.stringify(value),
);

const captureSearchSchema = type({
	"url?": sharedText,
	"title?": sharedText,
	"text?": sharedText,
});

export const Route = createFileRoute("/_app/capture")({
	validateSearch: captureSearchSchema,
	component: CaptureRoute,
});

function CaptureRoute() {
	const { t } = useI18n();
	const { tabCapture, capture } = useAppServices();
	const search = Route.useSearch();
	const shared = createMemo(() => draftFromShare(search()), {
		equals: isEqual,
	});
	const [draft, setDraft] = createSignal(() => shared());
	const navigate = useNavigate({ from: "/capture" });
	return (
		<Page title={t("common.capture")}>
			<div class="max-w-5xl page-gutter page-sections">
				<div class="surface panel-padding form-stack">
					<CaptureForm
						tabCapture={tabCapture}
						draft={draft()}
						onChange={setDraft}
						onSave={(target) =>
							capture.saveBookmark({ ...target, draft: draft() })
						}
						onSaved={() => {
							setDraft(emptyCaptureDraft);
							void navigate({ replace: true, search: {} });
						}}
					/>
				</div>
			</div>
		</Page>
	);
}
