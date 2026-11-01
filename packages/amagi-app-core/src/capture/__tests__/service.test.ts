import { firstValueFrom, NEVER } from "rxjs";
import { expect, it, onTestFinished, vi } from "vitest";
import type { AppCoreBookmarkNodeView } from "../../api-client";
import { createAppCoreDestroyRef } from "../../app/destroy-ref";
import { createMemoryStorageService } from "../../storage";
import { bookmarkNode } from "../../testing/bookmark.fixture";
import { ViewSessionService } from "../../view-session/service";
import { CaptureService } from "../index";

function fixture() {
	const destroyRef = createAppCoreDestroyRef();
	onTestFinished(() => destroyRef.destroy());
	const viewSession = new ViewSessionService({
		destroyRef,
		resumes: false,
		authService: {
			openLoginStorage: async () => null,
			loginInvalidated$: NEVER,
		},
	});
	const capture = new CaptureService({
		crypto: { randomUuid: () => crypto.randomUUID() },
		storageService: createMemoryStorageService(),
		viewSession,
	});
	const { promise, resolve } = Promise.withResolvers<AppCoreBookmarkNodeView>();
	const target = {
		client: { createNode: vi.fn(() => promise) },
		libraryId: "library",
		folderId: "root",
	};
	return {
		capture,
		target,
		finish: () => resolve(bookmarkNode({ id: "saved" })),
	};
}

const input = { url: "https://example.org/", title: "Original" };

it("isolates two captures with identical input from late callbacks and responses", async () => {
	const { capture, target, finish } = fixture();
	const id = capture.begin(input);
	const saving = capture.save({ id, target });
	const replacement = capture.begin(input);
	expect(replacement).not.toBe(id);
	capture.update({ id, changes: { title: "stale" } });
	capture.discard({ id });
	await expect(capture.save({ id, target })).rejects.toThrow(
		"no longer active",
	);
	expect(target.client.createNode).toHaveBeenCalledTimes(1);
	finish();
	await saving;
	expect(await firstValueFrom(capture.activeTask$)).toMatchObject({
		id: replacement,
		revision: 0,
		draft: input,
	});
	capture.discard({ id: replacement });
	expect(await firstValueFrom(capture.activeTask$)).toBeNull();
});

it("only clears the submitted revision and ignores unchanged edits", async () => {
	const { capture, target, finish } = fixture();
	const id = capture.begin(input);
	const saving = capture.save({ id, target });
	capture.update({ id, changes: { title: "Revised" } });
	capture.update({ id, changes: { title: "Revised" } });
	finish();
	await saving;
	expect(await firstValueFrom(capture.activeTask$)).toMatchObject({
		id,
		revision: 1,
		draft: { title: "Revised" },
	});
	await capture.save({ id, target });
	expect(await firstValueFrom(capture.activeTask$)).toBeNull();
});
