import { type } from "arktype";
import type { AppCoreCreateNodeInput } from "../api-client";
import { normalizeUrlInput, urlHost } from "../bookmarks/url";
import type { Translate } from "../i18n";

export interface CaptureInput {
	url?: string | undefined;
	title?: string | undefined;
	text?: string | undefined;
}

export const captureDraftSchema = type({
	url: "string",
	title: "string",
	notes: "string",
	tags: "string[]",
	starred: "boolean",
	"target?": { libraryId: "string", folderId: "string | null" },
});
export type CaptureDraft = typeof captureDraftSchema.infer;

export const emptyCaptureDraft: CaptureDraft = {
	url: "",
	title: "",
	notes: "",
	tags: [],
	starred: false,
};

/** The most a note may hold, in characters, as the server counts them. */
export const NOTES_LIMIT = 4000;

// Full-width punctuation ends an address even without a space after it.
const SHARED_ADDRESS =
	/https?:\/\/[^\s<>"“”‘’，。；：！？、（）「」『』【】《》]+/i;

/**
 * What a share sheet or bookmarklet sends. Apps that share only text put the
 * address somewhere inside it; whatever surrounds it becomes the note.
 */
export function draftFromShare(shared: CaptureInput): CaptureDraft {
	const text = shared.text?.trim() ?? "";
	const draft = {
		...emptyCaptureDraft,
		url: shared.url?.trim() ?? "",
		title: shared.title?.trim() ?? "",
		notes: text,
	};
	const found = draft.url ? null : text.match(SHARED_ADDRESS);
	if (!found) {
		return draft;
	}
	const url = trimSentenceEnd(found[0]);
	const before = text.slice(0, found.index).trimEnd();
	const after = text.slice((found.index ?? 0) + url.length);
	// Punctuation stays with the words before it, and goes when nothing follows.
	const notes = /^\p{P}*$/u.test(after)
		? before
		: /^\p{P}/u.test(after)
			? `${before}${after}`
			: `${before} ${after.trimStart()}`;
	return { ...draft, url, notes: notes.trim() };
}

/** A web address, or null. Anything can fill this form, so scripts are refused. */
export function parseWebAddress(input: string): string | null {
	const url = normalizeUrlInput(input);
	return url && /^https?:\/\//i.test(url) ? url : null;
}

export function prepareBookmark({
	draft,
	parentId,
}: {
	draft: CaptureDraft;
	parentId: string;
}) {
	const { title, notes, tags, starred } = draft;
	const url = parseWebAddress(draft.url);
	const description = notes.trim();
	const notesTooLong = [...description].length > NOTES_LIMIT;
	if (!url || notesTooLong) {
		return { valid: false, invalidUrl: !url, notesTooLong } as const;
	}
	const meta = {
		...(description ? { description } : {}),
		...(tags.length > 0 ? { tags: [...tags] } : {}),
		...(starred ? { starred } : {}),
	};
	const input: AppCoreCreateNodeInput = {
		parentId,
		nodeType: "bookmark",
		title: title.trim() || urlHost(url),
		url,
		...(Object.keys(meta).length > 0 ? { meta } : {}),
	};
	return { valid: true, input } as const;
}

/** The local date, as people would write it on a folder. */
export function sessionFolderTitle(
	now: Temporal.PlainDate,
	t: Translate,
): string {
	return t("capture.sessionDate", {
		date: now.toString(),
	});
}

/** Punctuation that ends the sentence, but not a bracket the address opened. */
function trimSentenceEnd(candidate: string): string {
	let url = candidate;
	for (;;) {
		const last = url.at(-1) ?? "";
		const opener = { ")": "(", "]": "[", "}": "{" }[last];
		const unmatched =
			opener !== undefined && url.split(last).length > url.split(opener).length;
		if (!unmatched && !/[.,;:!?'…]/.test(last)) {
			return url;
		}
		url = url.slice(0, -1);
	}
}
