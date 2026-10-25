// @vitest-environment happy-dom

import { fireEvent, screen, within } from "@solidjs/testing-library";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
	AppCoreListConflictsOptions,
	AppCoreSyncConflictView,
} from "../api-client";
import { openConflict, renderApp, testLibrary } from "../testing/app.fixture";

const { toastMock } = vi.hoisted(() => ({
	toastMock: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("solid-sonner", () => ({
	toast: toastMock,
	Toaster: () => null,
}));

afterEach(() => {
	vi.clearAllMocks();
});

const resolvedConflict: AppCoreSyncConflictView = {
	...openConflict,
	id: "conflict-2",
	conflictType: "some_new_type",
	state: "resolved",
	resolvedAt: "2026-12-01T01:00:00Z",
	resolvedBy: "user-1",
	resolution: "keep_local",
	resolutionNote: "Moved by hand",
};

describe("Conflicts route", () => {
	it("lists open conflicts by default and follows the filters in the URL", async () => {
		const listConflicts = vi.fn(
			async (options?: AppCoreListConflictsOptions) =>
				options?.state === "resolved" ? [resolvedConflict] : [openConflict],
		);
		const app = await renderApp({
			path: "/conflicts",
			client: {
				listConflicts,
				listLibraries: async () => [
					testLibrary,
					{ ...testLibrary, id: "other", name: "Work library" },
				],
			},
		});
		expect(
			await screen.findByText("Not allowed by the sync profile"),
		).toBeTruthy();
		expect(
			screen.getByText("Daily library, from MacBook Pro · Chrome"),
		).toBeTruthy();
		expect(screen.queryByText(/"reason": "node_readonly"/)).toBeNull();
		const conflictDetails = screen.getByText("Details").closest("details");
		if (!conflictDetails) {
			throw new Error("expected conflict details disclosure");
		}
		conflictDetails.open = true;
		fireEvent(conflictDetails, new Event("toggle"));
		expect(await screen.findByText(/"reason": "node_readonly"/)).toBeTruthy();
		expect(listConflicts).toHaveBeenLastCalledWith({
			state: "open",
			libraryId: undefined,
		});

		fireEvent.click(screen.getByRole("radio", { name: "Resolved" }));
		expect(await screen.findByText("Some new type")).toBeTruthy();
		expect(app.history.location.search).toBe("?state=resolved");
		expect(screen.getByText("Moved by hand")).toBeTruthy();
		expect(screen.getByText("Keep local")).toBeTruthy();
		expect(screen.queryByRole("button", { name: "Keep local" })).toBeNull();

		fireEvent.change(await screen.findByLabelText("Library"), {
			target: { value: "other" },
		});
		await vi.waitFor(() =>
			expect(listConflicts).toHaveBeenLastCalledWith({
				state: "resolved",
				libraryId: "other",
			}),
		);
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("falls back from a state and library the URL should not have", async () => {
		const listConflicts = vi.fn(async () => []);
		await renderApp({
			path: "/conflicts?state=bogus&libraryId=gone",
			client: { listConflicts },
		});
		expect(await screen.findByText("No open conflicts")).toBeTruthy();
		await vi.waitFor(() =>
			expect(listConflicts).toHaveBeenLastCalledWith({
				state: "open",
				libraryId: undefined,
			}),
		);
	});

	it("resolves after confirmation with a trimmed note and re-reads both lists", async () => {
		let rows = [openConflict];
		const listConflicts = vi.fn(async () => rows);
		const resolveConflict = vi.fn(async () => {
			rows = [];
			return resolvedConflict;
		});
		await renderApp({
			path: "/conflicts",
			client: { listConflicts, resolveConflict },
		});
		fireEvent.click(await screen.findByRole("button", { name: "Keep server" }));
		const dialog = await screen.findByRole("dialog");
		expect(resolveConflict).not.toHaveBeenCalled();
		fireEvent.input(within(dialog).getByLabelText("Note (optional)"), {
			target: { value: "  fine as is " },
		});
		flush();
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Keep server" }),
		);
		expect(await screen.findByText("No open conflicts")).toBeTruthy();
		expect(resolveConflict).toHaveBeenCalledWith({
			conflictId: "conflict-1",
			input: { resolution: "keep_server", note: "fine as is", execute: true },
		});
		expect(toastMock.success).toHaveBeenCalledOnce();
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("keeps the note when the server refuses, and leaves it out when blank", async () => {
		const resolveConflict = vi
			.fn()
			.mockRejectedValueOnce(new Error("conflict_already_resolved"))
			.mockResolvedValue(resolvedConflict);
		await renderApp({
			path: "/conflicts",
			client: { listConflicts: async () => [openConflict], resolveConflict },
		});
		fireEvent.click(
			await screen.findByRole("button", { name: "Mark resolved" }),
		);
		let dialog = await screen.findByRole("dialog");
		fireEvent.input(within(dialog).getByLabelText("Note (optional)"), {
			target: { value: "kept" },
		});
		flush();
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Mark resolved" }),
		);
		await vi.waitFor(() => expect(toastMock.error).toHaveBeenCalledOnce());
		await vi.waitFor(() =>
			expect(
				screen.getByRole<HTMLButtonElement>("button", { name: "Mark resolved" })
					.disabled,
			).toBe(false),
		);
		fireEvent.click(screen.getByRole("button", { name: "Mark resolved" }));
		dialog = await screen.findByRole("dialog");
		const note =
			within(dialog).getByLabelText<HTMLTextAreaElement>("Note (optional)");
		expect(note.value).toBe("kept");
		fireEvent.input(note, { target: { value: " " } });
		flush();
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Mark resolved" }),
		);
		await vi.waitFor(() =>
			expect(resolveConflict).toHaveBeenLastCalledWith({
				conflictId: "conflict-1",
				input: { resolution: "mark_resolved" },
			}),
		);
	});

	it("says what a resolution executes and lets it only be recorded", async () => {
		const resolveConflict = vi.fn(async () => resolvedConflict);
		const app = await renderApp({
			path: "/conflicts",
			client: { listConflicts: async () => [openConflict], resolveConflict },
		});
		for (const [label, effect] of [
			["Keep server", /sync position on the server/],
			["Keep local", /stale link/],
			["Duplicate both", /“Amagi Conflicts” folder/],
			["Skip or exclude", /excludes the folder/],
		] as const) {
			fireEvent.click(await screen.findByRole("button", { name: label }));
			const dialog = await screen.findByRole("dialog");
			expect(within(dialog).getByText(effect)).toBeTruthy();
			expect(
				within(dialog).getByRole<HTMLInputElement>("checkbox", {
					name: "Execute resolution action",
				}).checked,
			).toBe(true);
			fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
			await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		}

		fireEvent.click(screen.getByRole("button", { name: "Mark resolved" }));
		let dialog = await screen.findByRole("dialog");
		expect(within(dialog).queryByRole("checkbox")).toBeNull();
		expect(within(dialog).getByText(/No bookmark changes/)).toBeTruthy();
		fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
		await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

		fireEvent.click(screen.getByRole("button", { name: "Duplicate both" }));
		dialog = await screen.findByRole("dialog");
		fireEvent.click(within(dialog).getByRole("checkbox"));
		flush();
		expect(within(dialog).getByText(/No bookmark changes/)).toBeTruthy();
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Duplicate both" }),
		);
		await vi.waitFor(() =>
			expect(resolveConflict).toHaveBeenCalledWith({
				conflictId: "conflict-1",
				input: { resolution: "duplicate_both", execute: false },
			}),
		);
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("shows the executed action of a resolved conflict, and none on old records", async () => {
		const actions: Array<[Record<string, unknown> | null, string]> = [
			[
				{ kind: "realign_cursor", previousClock: 12, targetClock: 0 },
				"Sync position reset from 12 to 0",
			],
			[
				{
					kind: "quarantine_folder_ready",
					folderId: "folder",
					copiedNodeId: "copy",
				},
				"Copied to the “Amagi Conflicts” folder",
			],
			[
				{ kind: "exclude_rule_added", ruleId: "rule" },
				"Exclude rule added to the sync profile",
			],
			[{ kind: "cleared_mapping", clearedCount: 1 }, "1 stale link cleared"],
			[
				{ kind: "noop_recorded", reason: "no_excludable_folder" },
				"Nothing changed: there was no folder to exclude",
			],
			[{ kind: "some_new_action" }, "Some new action"],
			[null, ""],
		];
		const app = await renderApp({
			path: "/conflicts?state=resolved",
			client: {
				listConflicts: async () =>
					actions.map(([executedAction], index) => ({
						...resolvedConflict,
						id: `conflict-${index}`,
						executedAction,
					})),
			},
		});
		for (const [, text] of actions.slice(0, -1)) {
			expect(await screen.findByText(text)).toBeTruthy();
		}
		expect(screen.getAllByText("Action")).toHaveLength(actions.length - 1);
		expect(screen.queryByText(/"targetClock": 0/)).toBeNull();
		for (const summary of screen.getAllByText("Details")) {
			const details = summary.closest("details");
			if (details) {
				details.open = true;
				fireEvent(details, new Event("toggle"));
			}
		}
		expect(await screen.findByText(/"targetClock": 0/)).toBeTruthy();
		expect(app.solidDiagnostics()).toEqual([]);
	});

	it("shows a failure in place and retries it", async () => {
		const listConflicts = vi
			.fn<() => Promise<AppCoreSyncConflictView[]>>()
			.mockRejectedValueOnce(new Error("server is down"))
			.mockResolvedValue([openConflict]);
		await renderApp({ path: "/conflicts", client: { listConflicts } });
		expect(await screen.findByText("server is down")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Retry" }));
		expect(
			await screen.findByText(
				"This bookmark or folder is read-only under the active sync profile.",
			),
		).toBeTruthy();
	});
});
