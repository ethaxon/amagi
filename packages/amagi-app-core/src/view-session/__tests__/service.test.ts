import { type } from "arktype";
import { Subject } from "rxjs";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { createAppCoreDestroyRef } from "../../app/destroy-ref";
import { createMemoryStorageArea } from "../../storage/service";
import { HEARTBEAT_MS, RETENTION_MS, ViewSessionService } from "../service";

const sessionOwner = { kind: "session" } as const;
function field(service: ViewSessionService, matchId: string, key: string) {
	return service.resource({
		owner: { kind: "route", matchId },
		key,
		schema: type("string"),
	});
}

const page = "/sync/work";
let area = createMemoryStorageArea();
let clock = 0;

/** Fake timers do not move the native `Temporal` clock, so both are stepped. */
function pass(milliseconds: number) {
	const end = clock + milliseconds;
	while (clock < end) {
		const step = Math.min(1000, end - clock);
		clock += step;
		vi.advanceTimersByTime(step);
	}
}

function surface({
	resumes = true,
	signedIn = true,
	isCurrent = async () => true,
} = {}) {
	const destroyRef = createAppCoreDestroyRef();
	onTestFinished(() => destroyRef.destroy());
	const loginInvalidated$ = new Subject<void>();
	const openLoginStorage = vi.fn(async () =>
		signedIn ? { area, isCurrent } : null,
	);
	const service = new ViewSessionService({
		destroyRef,
		authService: { openLoginStorage, loginInvalidated$ },
		resumes,
	});
	return {
		service,
		loginInvalidated$,
		openLoginStorage,
		close: () => destroyRef.destroy(),
	};
}
beforeEach(() => {
	clock = 1_800_000_000_000;
	vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
	vi.spyOn(Temporal.Now, "instant").mockImplementation(() =>
		Temporal.Instant.fromEpochMilliseconds(clock),
	);
	area = createMemoryStorageArea();
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

it("picks up the pages and the entries of a surface that was closed", async () => {
	const closed = surface();
	expect(await closed.service.open()).toEqual([]);
	closed.service.enter({
		index: 0,
		url: page,
		routeMatchIds: ["sync", "work"],
	});
	closed.service.enter({ index: 1, url: "/libraries/a", routeMatchIds: ["a"] });
	const compose = {
		owner: { kind: "route", matchId: "a" },
		key: "compose",
		schema: type({ title: "string" }),
	} as const;
	closed.service.resource(compose).set({ title: "Typed" });
	const scroll = {
		owner: compose.owner,
		key: "scroll",
		schema: type("number"),
	} as const;
	closed.service.resource(scroll).set(40);
	closed.service.resource(scroll).clear();
	closed.close();

	const { service } = surface();
	expect(await service.open()).toEqual([page, "/libraries/a"]);
	expect(service.resource(compose).value).toEqual({ title: "Typed" });
	expect(service.resource(scroll).value).toBeUndefined();
	expect(
		service.resource({ ...compose, owner: { kind: "route", matchId: "b" } })
			.value,
	).toBeUndefined();
});

it("forgets what a left page kept, and keeps what its layouts still hold", async () => {
	const { service } = surface();
	await service.open();
	service.enter({ index: 0, url: page, routeMatchIds: ["sync", "work"] });
	field(service, "sync", "link").set("a");
	field(service, "work", "settings").set("b");
	service.enter({
		index: 1,
		url: "/sync/home",
		routeMatchIds: ["sync", "home"],
	});
	expect(field(service, "sync", "link").value).toBe("a");
	expect(field(service, "work", "settings").value).toBeUndefined();
	service.enter({ index: 0, url: page, routeMatchIds: ["sync", "work"] });
	expect(field(service, "work", "settings").value).toBeUndefined();
	expect(JSON.stringify(await area.keys())).not.toContain("settings");
});

it("discards exited matches even when the destination must not reopen", async () => {
	const closed = surface();
	await closed.service.open();
	closed.service.enter({ index: 0, url: page, routeMatchIds: ["work"] });
	field(closed.service, "work", "settings").set("typed");
	closed.service.enter({ index: 1, url: null, routeMatchIds: ["capture"] });
	closed.close();

	const { service } = surface();
	expect(await service.open()).toEqual([page]);
	expect(field(service, "work", "settings").value).toBeUndefined();
});

it("follows going back", async () => {
	const { service, close } = surface();
	await service.open();
	service.enter({ index: 0, url: page, routeMatchIds: [] });
	service.enter({ index: 1, url: "/libraries/a", routeMatchIds: [] });
	service.enter({ index: 2, url: "/libraries/b", routeMatchIds: [] });
	service.enter({ index: 1, url: "/libraries/a?nodeId=1", routeMatchIds: [] });
	close();
	expect(await surface().service.open()).toEqual([
		page,
		"/libraries/a?nodeId=1",
	]);
});

it("counts the retention from when the surface was last open", async () => {
	const closed = surface();
	await closed.service.open();
	closed.service.enter({ index: 0, url: page, routeMatchIds: ["work"] });
	field(closed.service, "work", "settings").set("typed");
	// Read for longer than the retention without touching anything.
	pass(RETENTION_MS * 2);
	closed.close();

	pass(RETENTION_MS - HEARTBEAT_MS - 1);
	const reopened = surface();
	expect(await reopened.service.open()).toEqual([page]);
	reopened.close();

	pass(RETENTION_MS);
	const late = surface();
	expect(await late.service.open()).toEqual([]);
	expect(field(late.service, "work", "settings").value).toBeUndefined();
	expect(await area.keys()).toEqual(["session"]);
});

it("does not publish reads completed after the login was invalidated", async () => {
	const first = surface();
	await first.service.open();
	first.service.enter({ index: 0, url: page, routeMatchIds: ["work"] });
	field(first.service, "work", "settings").set("old");
	first.close();
	const next = surface({ isCurrent: async () => false });
	expect(await next.service.open()).toEqual([]);
	expect(field(next.service, "work", "settings").value).toBeUndefined();
});

it("stops retaining a route entry when the same match loses its resumable URL", async () => {
	const { service } = surface();
	await service.open();
	const routeMatchIds = ["layout", "search"];
	service.enter({ index: 0, url: "/search", routeMatchIds });
	field(service, "layout", "tab").set("active");
	const dialog = field(service, "search", "dialog");
	dialog.set("open");
	service.enter({ index: 0, url: null, routeMatchIds });
	dialog.set("late update");
	expect(field(service, "search", "dialog").value).toBeUndefined();
	expect(field(service, "layout", "tab").value).toBe("active");
});

it("keeps nothing once the session ended, whatever is still on screen", async () => {
	const { service, loginInvalidated$ } = surface();
	await service.open();
	field(service, "work", "settings").set("typed");
	loginInvalidated$.next();
	expect(field(service, "work", "settings").value).toBeUndefined();
	const write = vi.spyOn(area, "setJson");
	field(service, "work", "settings").set("typed");
	service.enter({ index: 0, url: page, routeMatchIds: ["work"] });
	pass(HEARTBEAT_MS);
	expect(write).not.toHaveBeenCalled();
});

it("does not open an area on a surface that does not resume", async () => {
	const options = surface({ resumes: false });
	expect(await options.service.open()).toEqual([]);
	expect(options.openLoginStorage).not.toHaveBeenCalled();
});

it("keeps nothing without anyone signed in", async () => {
	const { service } = surface({ signedIn: false });
	expect(await service.open()).toEqual([]);
	service.enter({ index: 0, url: page, routeMatchIds: ["work"] });
	field(service, "work", "settings").set("typed");
	expect(await area.keys()).toEqual([]);
});

it("still works when the storage is full", async () => {
	area.setJson = async () => {
		throw new Error("QUOTA_BYTES quota exceeded");
	};
	const { service } = surface();
	await service.open();
	field(service, "work", "settings").set("typed");
	expect(field(service, "work", "settings").value).toBe("typed");
});

it("rejects obsolete snapshots and late writes for exited matches", async () => {
	const first = surface();
	await first.service.open();
	first.service.enter({ index: 0, url: page, routeMatchIds: ["form"] });
	const late = field(first.service, "form", "late");
	first.service.enter({ index: 1, url: null, routeMatchIds: ["private"] });
	late.set("stale");
	expect(field(first.service, "form", "late").value).toBeUndefined();
	first.close();
	const key = "session";
	const record = await area.getJson<object>(key);
	await area.setJson(key, { ...record, version: 0 });
	expect(await surface().service.open()).toEqual([]);
});

it("keeps a login resource apart from a same-named route entry and releases it explicitly", async () => {
	const options = {
		owner: sessionOwner,
		key: "edit",
		schema: type({ text: "string" }),
	};
	const entry = { index: 0, url: page, routeMatchIds: ["work"] };
	const first = surface();
	const draft = first.service.resource(options);
	await first.service.open();
	first.service.enter(entry);
	draft.set({ text: "original" });
	draft.update((current) => ({ text: `${current.text} edit` }));
	field(first.service, "work", "edit").set("route");
	first.service.enter({ index: 1, url: null, routeMatchIds: ["other"] });
	expect(field(first.service, "work", "edit").value).toBeUndefined();
	first.close();
	const next = surface();
	const restored = next.service.resource(options);
	await next.service.open();
	// A task does not depend on where the first navigation leads, or how long it takes.
	expect(restored.value).toEqual({ text: "original edit" });
	next.service.enter(entry);
	expect(restored.value).toEqual({ text: "original edit" });
	restored.clear();
	next.close();
	const last = surface();
	const absent = last.service.resource(options);
	await last.service.open();
	last.service.enter(entry);
	expect(absent.value).toBeUndefined();
});

it("discards a restored resource on entering a private page and carries no private edits out", async () => {
	const options = { owner: sessionOwner, key: "edit", schema: type("string") };
	const first = surface();
	const draft = first.service.resource(options);
	await first.service.open();
	first.service.enter({ index: 0, url: page, routeMatchIds: ["work"] });
	draft.set("ordinary");
	first.close();
	const next = surface();
	const restored = next.service.resource(options);
	await next.service.open();
	next.service.enter({
		index: 1,
		url: null,
		privateView: true,
		routeMatchIds: ["private"],
	});
	expect(restored.value).toBeUndefined();
	restored.set("only here");
	expect(restored.value).toBe("only here");
	expect(await area.keys()).toEqual(["session"]);
	next.service.enter({ index: 2, url: page, routeMatchIds: ["work"] });
	expect(restored.value).toBeUndefined();
	restored.set("new task");
	next.loginInvalidated$.next();
	expect(restored.value).toBeUndefined();
});

it("says when it has opened, with whatever was kept already there", async () => {
	const options = { owner: sessionOwner, key: "edit", schema: type("string") };
	const first = surface();
	const draft = first.service.resource(options);
	const opened: unknown[] = [];
	first.service.opened$.subscribe(() => {
		opened.push(draft.value);
		draft.set("begun before any page");
	});
	await first.service.open();
	first.close();
	const next = surface();
	const restored = next.service.resource(options);
	next.service.opened$.subscribe(() => opened.push(restored.value));
	await next.service.open();
	expect(opened).toEqual([undefined, "begun before any page"]);
	const failing = surface();
	failing.openLoginStorage.mockRejectedValueOnce(new Error("unavailable"));
	const proceed = vi.fn();
	failing.service.opened$.subscribe(proceed);
	await expect(failing.service.open()).rejects.toThrow("unavailable");
	expect(proceed).toHaveBeenCalledOnce();
});

it("rejects an incompatible resource without losing other entries or the page history", async () => {
	const first = surface();
	const old = first.service.resource({
		owner: sessionOwner,
		key: "entry",
		schema: type("string"),
	});
	await first.service.open();
	first.service.enter({ index: 0, url: page, routeMatchIds: ["work"] });
	field(first.service, "work", "title").set("still valid");
	old.set("obsolete");
	first.close();
	const next = surface();
	const resource = next.service.resource({
		owner: sessionOwner,
		key: "entry",
		schema: type({ text: "string" }),
	});
	expect(await next.service.open()).toEqual([page]);
	next.service.enter({ index: 0, url: page, routeMatchIds: ["work"] });
	expect(resource.value).toBeUndefined();
	expect(field(next.service, "work", "title").value).toBe("still valid");
});

it("reuses a typed binding until its route exits and rejects a conflicting declaration", async () => {
	const { service } = surface();
	await service.open();
	const owner = { kind: "route", matchId: "work" } as const;
	const entry = { index: 0, url: page, routeMatchIds: ["work"] };
	service.enter(entry);
	const original = field(service, "work", "edit");
	expect(field(service, "work", "edit")).toBe(original);
	expect(() =>
		service.resource({ owner, key: "edit", schema: type("number") }),
	).toThrow("Conflicting");
	service.enter({ index: 1, url: "/sync", routeMatchIds: ["sync"] });
	service.enter(entry);
	const replacement = field(service, "work", "edit");
	replacement.set("current");
	original.set("late");
	expect(replacement.value).toBe("current");
});

it("keeps a newer change when validation of a lazily declared resource finishes late", async () => {
	const first = surface();
	const pageEntry = { index: 0, url: page, routeMatchIds: ["work"] };
	const options = { owner: sessionOwner, key: "edit" };
	await first.service.open();
	first.service.enter(pageEntry);
	first.service.resource({ ...options, schema: type("string") }).set("stored");
	first.close();
	const next = surface();
	await next.service.open();
	next.service.enter(pageEntry);
	const pending = Promise.withResolvers<{ value: string }>();
	const resource = next.service.resource<string>({
		...options,
		schema: {
			"~standard": {
				version: 1,
				vendor: "test",
				validate: () => pending.promise,
			},
		},
	});
	resource.set("edited");
	pending.resolve({ value: "stored" });
	await pending.promise;
	expect(resource.value).toBe("edited");
});
