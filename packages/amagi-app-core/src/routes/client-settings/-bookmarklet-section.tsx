import Copy from "@lucide/solid/icons/copy";
import { createMemo } from "solid-js";
import { toast } from "solid-sonner";
import { useAppServices } from "../../app";

import { Field } from "../../components/ui/field";
import { SettingRow } from "../../components/ui/setting-row";
import { useI18n } from "../../i18n";

export function BookmarkletSection(props: { captureUrl: string }) {
	const { t } = useI18n();
	const { presentation } = useAppServices().hostConfig;

	const bookmarklet = createMemo(() => createBookmarklet(props.captureUrl));
	let snippet: HTMLTextAreaElement | undefined;

	const copy = async () => {
		try {
			await presentation.writeClipboardText(bookmarklet());
			toast.success(t("settings.copiedTheBookmarklet"));
		} catch {
			// Clipboard access needs a secure page; selecting always works.
			snippet?.select();
			toast.info(t("settings.pressCopyOnKeyboardCopy"));
		}
	};

	return (
		<SettingRow
			description={t("settings.saveAddressBookmarkBrowserOn")}
			section="bookmarklet"
			title={t("settings.bookmarklet")}
		>
			<Field
				for="client-settings-bookmarklet"
				label={t("settings.bookmarkAddress")}
			>
				<textarea
					class="textarea min-h-16 w-full break-all font-mono text-[0.8125rem]"
					id="client-settings-bookmarklet"
					onFocus={(event) => event.currentTarget.select()}
					readonly
					ref={(element) => {
						snippet = element;
					}}
					rows={3}
					spellcheck="false"
					value={bookmarklet()}
				/>
			</Field>
			<div>
				<button
					class="btn btn-tint btn-sm"
					onClick={() => void copy()}
					type="button"
				>
					<Copy aria-hidden="true" class="size-4" />
					{t("settings.copyBookmarklet")}
				</button>
			</div>
		</SettingRow>
	);
}

export function createBookmarklet(captureUrl: string): string {
	const script = `(()=>{open(${JSON.stringify(`${captureUrl}?`)}+new URLSearchParams({url:location.href,title:document.title,text:String(getSelection()||"")}),"_blank","noopener")})()`;
	return `javascript:${encodeURIComponent(script)}`;
}
