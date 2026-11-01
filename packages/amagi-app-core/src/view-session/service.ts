import type { StandardSchemaV1 } from "@standard-schema/spec";
import { type } from "arktype";
import { ReplaySubject } from "rxjs";
import { type AppCoreDestroyRef, ScopedService } from "../app/destroy-ref";
import type { AuthService } from "../auth/service";
import type { StorageArea } from "../storage/service";
import {
	ViewResource,
	type ViewResourceKey,
	type ViewResourceOwner,
	viewResourceOwnerSchema,
} from "./resource";

/** Measured from the last edit, navigation or heartbeat, not popup destruction. */
export const RETENTION_MS = 5 * 60_000;
export const HEARTBEAT_MS = 15_000;
const MAX_PAGES = 30;
const sessionRecord = type({
	version: "1",
	seenAt: "number",
	pages: "string[]",
	entryIds: "string[]",
});
const entryRecord = type({
	owner: viewResourceOwnerSchema,
	key: "string | (string | null)[]",
	value: "unknown",
});
function entryId({ owner, key }: ViewResourceKey) {
	return JSON.stringify(
		owner.kind === "route"
			? [owner.kind, owner.matchId, key]
			: [owner.kind, key],
	);
}
const now = () => Temporal.Now.instant().epochMilliseconds;

interface ResourceBinding {
	schema: StandardSchemaV1;
	owner: ViewResourceOwner;
	resource: Pick<
		ViewResource<unknown>,
		"restore" | "clear" | "release" | "dispose"
	>;
}

interface ViewSessionDependencies {
	destroyRef: AppCoreDestroyRef;
	authService: Pick<AuthService, "openLoginStorage" | "loginInvalidated$">;
	resumes: boolean;
}

/**
 * A login owns the page history, route entries and independent task resources.
 * A popup cannot flush on close, so edits and activity are recorded as they happen.
 */
export class ViewSessionService extends ScopedService<ViewSessionDependencies> {
	private readonly resources = new Map<string, ResourceBinding>();
	private readonly opened = new ReplaySubject<void>(1);
	/** Nothing restored can replace what is set from here on. */
	readonly opened$ = this.opened.asObservable();
	/** Surfaces start on ordinary pages, as the private ones never reopen. */
	private isPrivateView = false;

	private area: StorageArea | null = null;
	private ended = false;
	private activeMatches?: ReadonlySet<string>;
	/** Oldest first, at the place each has in the router's history. */
	private pages: { index: number; url: string }[] = [];
	private entries = new Map<string, ViewResourceKey & { value: unknown }>();
	private heartbeat: ReturnType<typeof setInterval> | undefined;

	constructor(deps: ViewSessionDependencies) {
		super(deps);

		const subscription = deps.authService.loginInvalidated$.subscribe(() => {
			this.stop();
			this.pages = [];
			this.entries.clear();
			for (const { resource } of this.resources.values()) resource.release();
		});
		this.destroyRef.onDestroy(() => {
			subscription.unsubscribe();
			this.opened.complete();
			for (const { resource } of this.resources.values()) resource.dispose();
			this.resources.clear();
			this.stop();
		});
	}

	/** Routes declare their resources when mounted, after open has loaded raw snapshots. */
	resource<T>({
		owner,
		key,
		schema,
	}: ViewResourceKey & {
		schema: StandardSchemaV1<unknown, T>;
	}): ViewResource<T> {
		const id = entryId({ owner, key });
		const bound = this.resources.get(id);
		// The owner and key identify one typed resource, including across remounts.
		if (bound) {
			if (bound.schema !== schema)
				throw new Error(`Conflicting view resource schemas for ${id}`);
			return bound.resource as ViewResource<T>;
		}
		if (this.ended) return new ViewResource<T>({ schema });
		const resource = new ViewResource<T>({
			schema,
			persist: (value) => {
				if (!this.area || this.isPrivateView) return;
				if (
					owner.kind === "route" &&
					this.activeMatches &&
					!this.activeMatches.has(owner.matchId)
				)
					return;
				if (value === undefined) {
					this.remove(id);
				} else {
					const entry = { owner, key, value };
					this.entries.set(id, entry);
					this.settle(this.area.setJson(`entry.${id}`, entry));
				}
				this.saveSession();
			},
			release: () => this.resources.delete(id),
		});
		this.resources.set(id, { owner, resource, schema });
		const saved = this.entries.get(id);
		if (saved) void resource.restore(saved.value);
		return resource;
	}

	/**
	 * Starts keeping the view and answers with the pages to start the router's
	 * history with, the last one on top. Without a session to pick up it is empty.
	 */
	async open(): Promise<string[]> {
		try {
			return await this.reopen();
		} finally {
			this.opened.next();
			this.opened.complete();
		}
	}

	private async reopen(): Promise<string[]> {
		if (!this.deps.resumes || this.ended) return [];
		const scope = await this.deps.authService.openLoginStorage({
			namespace: "view",
		});
		if (!scope || this.ended) return [];
		const { area } = scope;
		const record = await area.getJson<unknown>("session");
		const entries = new Map<string, typeof entryRecord.infer>();
		let pages: string[] = [];

		if (
			sessionRecord.allows(record) &&
			now() >= record.seenAt &&
			now() - record.seenAt < RETENTION_MS &&
			record.pages.length <= MAX_PAGES &&
			record.pages.every((url) => /^\/(?!\/)[^#\\\s]*$/.test(url))
		) {
			await Promise.all(
				record.entryIds.map(async (id) => {
					const entry = await area.getJson<unknown>(`entry.${id}`);
					if (entryRecord.allows(entry) && id === entryId(entry)) {
						entries.set(id, entry);
					}
				}),
			);
			pages = record.pages;
		} else {
			await area.clear().catch(() => undefined);
		}
		// Keep asynchronous reads private until the login that started them is confirmed.
		if (!(await scope.isCurrent()) || this.ended) return [];
		this.area = area;
		this.entries = entries;
		for (const [id, { resource }] of this.resources) {
			const saved = entries.get(id);
			if (saved) void resource.restore(saved.value);
		}
		this.pages = pages.map((url, index) => ({ index, url }));
		this.heartbeat = setInterval(() => this.saveSession(), HEARTBEAT_MS);
		this.saveSession();
		return this.pages.map(({ url }) => url);
	}

	/** The router settled on a page. Its `url` is null if it must not reopen. */
	enter(page: {
		index: number;
		url: string | null;
		routeMatchIds: string[];
		privateView?: boolean;
	}) {
		const { index, routeMatchIds, privateView = false } = page;
		const url = privateView ? null : page.url;
		const crossing = this.isPrivateView !== privateView;
		this.isPrivateView = privateView;
		this.activeMatches = new Set(
			privateView
				? []
				: url === null
					? routeMatchIds.slice(0, -1)
					: routeMatchIds,
		);
		for (const { owner, resource } of this.resources.values()) {
			if (owner.kind === "route") {
				if (!this.activeMatches.has(owner.matchId)) resource.release();
			} else if (crossing) {
				resource.clear();
			}
		}
		if (this.area) {
			// Going back, or replacing a page, drops what was above it.
			this.pages = this.pages.filter((entry) => entry.index < index);
			if (url !== null) {
				this.pages = [...this.pages, { index, url }].slice(-MAX_PAGES);
			}
			for (const [id, { owner }] of this.entries) {
				if (
					owner.kind === "session"
						? privateView
						: !this.activeMatches.has(owner.matchId)
				)
					this.remove(id);
			}
			this.saveSession();
		}
	}

	private remove(id: string) {
		if (this.entries.delete(id) && this.area) {
			this.settle(this.area.remove(`entry.${id}`));
		}
	}

	private saveSession() {
		if (!this.area) return;

		this.settle(
			this.area.setJson("session", {
				version: 1,
				seenAt: now(),
				entryIds: [...this.entries.keys()],
				pages: this.pages.map(({ url }) => url),
			} satisfies typeof sessionRecord.infer),
		);
	}

	/** Keeps nothing more; what is already stored stays. */
	private stop() {
		this.ended = true;
		this.area = null;
		clearInterval(this.heartbeat);
	}

	/** Losing an entry to a full or missing storage must not break the page. */
	private settle(write: Promise<void>) {
		void write.catch(() => undefined);
	}
}
