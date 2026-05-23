import {
	type FactoryProvider,
	InjectionToken,
	Injector,
	inject,
	type Provider,
	runInInjectionContext,
} from "injection-js";
import { atomWithObservable } from "jotai/utils";
import { atom, createStore } from "jotai/vanilla";
import {
	BehaviorSubject,
	catchError,
	combineLatest,
	concatMap,
	distinctUntilChanged,
	EMPTY,
	from,
	map,
	Subject,
	takeUntil,
} from "rxjs";
import { APP_CORE_DESTROY_REF } from "../app/destroy-ref";
import { provideAppInitializer } from "../app/initializer";
import {
	APP_CORE_ENDPOINTS_SERVICE,
	type EndpointsService,
	type EndpointsSnapshot,
} from "../endpoints/service";
import {
	APP_CORE_SETTINGS_SERVICE,
	type SettingsService,
} from "../settings/service";
import { isAppCoreClientSettingsConfigured } from "../settings/utils";
import {
	AuthSourceSessionStatus,
	type AuthSourceSessionView,
	type ClientSettingsV1,
} from "./client-meta";
import type { AmagiAuthClient } from "./web";

export interface AppCoreAuthClientHandle {
	readonly source: string;
	readonly client: AmagiAuthClient;
	dispose?(): void;
}

export interface CreateAppCoreAuthClientOptions {
	source: string;
	settings: ClientSettingsV1;
}

export interface AppCoreAuthClientFactory {
	createClient(
		options: CreateAppCoreAuthClientOptions,
	): AppCoreAuthClientHandle;
}

export const APP_CORE_AUTH_CLIENT_FACTORY =
	new InjectionToken<AppCoreAuthClientFactory>("APP_CORE_AUTH_CLIENT_FACTORY");

export const APP_CORE_INITIAL_AUTH_SESSIONS = new InjectionToken<
	Record<string, AuthSourceSessionView>
>("APP_CORE_INITIAL_AUTH_SESSIONS");

export const APP_CORE_AUTH_SERVICE = new InjectionToken<AuthService>(
	"APP_CORE_AUTH_SERVICE",
);

export interface ProvideAuthOptions {
	initialSessions?: Record<string, AuthSourceSessionView>;
	startOnInitialize?: boolean;
}

function hasUsableAuthorizationHeader(
	header: string | null | undefined,
): boolean {
	return typeof header === "string" && header.trim().length > 0;
}

function areSessionsEqual(
	left: Record<string, AuthSourceSessionView>,
	right: Record<string, AuthSourceSessionView>,
): boolean {
	const leftEntries = Object.entries(left);
	const rightEntries = Object.entries(right);
	if (leftEntries.length !== rightEntries.length) {
		return false;
	}
	for (const [source, session] of leftEntries) {
		if (right[source] !== session) {
			return false;
		}
	}
	return true;
}

function areSessionViewsEqual(
	left: AuthSourceSessionView | null,
	right: AuthSourceSessionView | null,
): boolean {
	if (left === right) {
		return true;
	}
	if (!left || !right) {
		return false;
	}
	return (
		left.source === right.source &&
		left.displayName === right.displayName &&
		left.status === right.status &&
		left.subject === right.subject &&
		left.message === right.message &&
		left.authorizationHeader === right.authorizationHeader
	);
}

function areSynchronizingSourcesEqual(
	left: Record<string, true>,
	right: Record<string, true>,
): boolean {
	const leftSources = Object.keys(left);
	const rightSources = Object.keys(right);
	if (leftSources.length !== rightSources.length) {
		return false;
	}
	return leftSources.every((source) => right[source] === true);
}

interface Deferred<T> {
	promise: Promise<T>;
	resolve(value: T | PromiseLike<T>): void;
	reject(reason?: unknown): void;
}

interface SynchronizeRequest {
	deferred?: Deferred<void>;
}

interface SessionCommandRequest {
	kind: "login" | "logout";
	source: string;
	deferred: Deferred<void>;
}

function createDeferred<T>(): Deferred<T> {
	let resolve!: (value: T | PromiseLike<T>) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((resolvePromise, rejectPromise) => {
		resolve = resolvePromise;
		reject = rejectPromise;
	});
	return {
		promise,
		resolve,
		reject,
	};
}

export class AuthService {
	private readonly destroyRef = inject(APP_CORE_DESTROY_REF);
	private readonly clientFactory = inject(APP_CORE_AUTH_CLIENT_FACTORY);
	private readonly endpointsService = inject<EndpointsService>(
		APP_CORE_ENDPOINTS_SERVICE,
	);
	private readonly settingsService = inject<SettingsService>(
		APP_CORE_SETTINGS_SERVICE,
	);
	private readonly initialSessions =
		inject(APP_CORE_INITIAL_AUTH_SESSIONS, { optional: true }) ?? {};
	private readonly handles = new Map<string, AppCoreAuthClientHandle>();
	private currentSettings: ClientSettingsV1 | null = null;
	private currentEndpointSnapshot: EndpointsSnapshot | null = null;
	private readonly destroy$ = this.destroyRef.destroyed$;
	private readonly synchronizeEnabledSourcesRequestsSubject =
		new Subject<SynchronizeRequest>();
	private readonly synchronizeSelectedSourceRequestsSubject =
		new Subject<SynchronizeRequest>();
	private readonly pendingSynchronizationDeferreds = new Set<Deferred<void>>();
	private readonly sessionCommandRequestsSubject =
		new Subject<SessionCommandRequest>();
	private readonly pendingSessionCommandDeferreds = new Set<Deferred<void>>();
	private pendingSettingsReconciliation = Promise.resolve();
	private readonly pendingSourceSynchronizations = new Map<
		string,
		Promise<void>
	>();
	private readonly sessionsSubject = new BehaviorSubject<
		Record<string, AuthSourceSessionView>
	>({});
	private readonly synchronizingSourcesSubject = new BehaviorSubject<
		Record<string, true>
	>({});
	readonly store = createStore();
	private readonly writableSessionsAtom = atom<
		Record<string, AuthSourceSessionView>
	>({});
	private readonly writableSynchronizingSourcesAtom = atom<
		Record<string, true>
	>({});
	readonly sessions$ = this.sessionsSubject.pipe(
		distinctUntilChanged(areSessionsEqual),
	);
	readonly synchronizingSources$ = this.synchronizingSourcesSubject.pipe(
		distinctUntilChanged(areSynchronizingSourcesEqual),
	);
	readonly selectedSession$ = combineLatest([
		this.sessions$,
		this.settingsService.settings$,
	]).pipe(
		map(([sessions, settings]) => {
			const selectedAuthSource = settings.selectedAuthSource;
			if (!selectedAuthSource) {
				return null;
			}
			return sessions[selectedAuthSource] ?? null;
		}),
		distinctUntilChanged(areSessionViewsEqual),
	);
	readonly usableAuthorizationHeader$ = this.selectedSession$.pipe(
		map((session) => {
			if (!session) {
				return null;
			}
			return hasUsableAuthorizationHeader(session.authorizationHeader)
				? session.authorizationHeader
				: null;
		}),
		distinctUntilChanged(),
	);
	readonly isAuthenticated$ = this.selectedSession$.pipe(
		map(
			(session) =>
				session?.status === AuthSourceSessionStatus.Authenticated &&
				hasUsableAuthorizationHeader(session.authorizationHeader),
		),
		distinctUntilChanged(),
	);
	readonly sessionsBridgeAtom = atomWithObservable(() => this.sessions$, {
		initialValue: {},
	});
	readonly synchronizingSourcesBridgeAtom = atomWithObservable(
		() => this.synchronizingSources$,
		{
			initialValue: {},
		},
	);
	readonly selectedSessionBridgeAtom = atomWithObservable(
		() => this.selectedSession$,
		{
			initialValue: null,
		},
	);
	readonly usableAuthorizationHeaderBridgeAtom = atomWithObservable(
		() => this.usableAuthorizationHeader$,
		{
			initialValue: null,
		},
	);
	readonly isAuthenticatedBridgeAtom = atomWithObservable(
		() => this.isAuthenticated$,
		{
			initialValue: false,
		},
	);
	readonly sessionsAtom = atom((get) => get(this.writableSessionsAtom));
	readonly synchronizingSourcesAtom = atom((get) =>
		get(this.writableSynchronizingSourcesAtom),
	);
	private disposed = false;

	constructor() {
		this.settingsService.settings$
			.pipe(takeUntil(this.destroy$))
			.subscribe((settings) => {
				if (this.currentSettings === null) {
					this.currentSettings = settings;
					this.applySessions(this.initialSessions);
					return;
				}

				this.pendingSettingsReconciliation = this.pendingSettingsReconciliation
					.then(
						() => this.reconcileSettings(settings),
						() => this.reconcileSettings(settings),
					)
					.catch(() => {});
				this.startSessionSynchronization();
			});

		this.endpointsService.snapshot$
			.pipe(takeUntil(this.destroy$))
			.subscribe((snapshot) => {
				this.currentEndpointSnapshot = snapshot;
				if (this.currentSettings !== null) {
					this.refreshSessionViews();
				}
			});

		this.synchronizeEnabledSourcesRequestsSubject
			.pipe(
				concatMap(({ deferred }) =>
					from(this.synchronizeEnabledSourcesNow()).pipe(
						map(() => deferred),
						catchError((error) => {
							if (deferred) {
								this.pendingSynchronizationDeferreds.delete(deferred);
								deferred.reject(error);
							}
							return EMPTY;
						}),
					),
				),
				takeUntil(this.destroy$),
			)
			.subscribe((deferred) => {
				if (!deferred) {
					return;
				}
				this.pendingSynchronizationDeferreds.delete(deferred);
				deferred.resolve();
			});

		this.synchronizeSelectedSourceRequestsSubject
			.pipe(
				concatMap(({ deferred }) =>
					from(this.synchronizeSelectedSourceNow()).pipe(
						map(() => deferred),
						catchError((error) => {
							if (deferred) {
								this.pendingSynchronizationDeferreds.delete(deferred);
								deferred.reject(error);
							}
							return EMPTY;
						}),
					),
				),
				takeUntil(this.destroy$),
			)
			.subscribe((deferred) => {
				if (!deferred) {
					return;
				}
				this.pendingSynchronizationDeferreds.delete(deferred);
				deferred.resolve();
			});

		this.sessionCommandRequestsSubject
			.pipe(
				concatMap((request) =>
					from(this.runSessionCommand(request)).pipe(
						map(() => request.deferred),
						catchError((error) => {
							this.pendingSessionCommandDeferreds.delete(request.deferred);
							request.deferred.reject(error);
							return EMPTY;
						}),
					),
				),
				takeUntil(this.destroy$),
			)
			.subscribe((deferred) => {
				this.pendingSessionCommandDeferreds.delete(deferred);
				deferred.resolve();
			});

		this.destroyRef.onDestroy(() => {
			this.finalizeDispose();
		});
	}

	async ensureReady(): Promise<void> {
		if (this.isClosed()) {
			throw new Error("AuthService has been disposed");
		}

		const deferred = createDeferred<void>();
		this.pendingSynchronizationDeferreds.add(deferred);
		this.synchronizeEnabledSourcesRequestsSubject.next({ deferred });
		await deferred.promise;
	}

	startSessionSynchronization(): void {
		if (this.isClosed()) {
			return;
		}

		this.synchronizeEnabledSourcesRequestsSubject.next({});
	}

	async waitForSelectedSessionSynchronization(): Promise<void> {
		if (this.isClosed()) {
			throw new Error("AuthService has been disposed");
		}

		const deferred = createDeferred<void>();
		this.pendingSynchronizationDeferreds.add(deferred);
		this.synchronizeSelectedSourceRequestsSubject.next({ deferred });
		await deferred.promise;
	}

	async login(source: string): Promise<void> {
		if (this.isClosed()) {
			throw new Error("AuthService has been disposed");
		}

		const deferred = createDeferred<void>();
		this.pendingSessionCommandDeferreds.add(deferred);
		this.sessionCommandRequestsSubject.next({
			kind: "login",
			source,
			deferred,
		});
		await deferred.promise;
	}

	async logout(source: string): Promise<void> {
		if (this.isClosed()) {
			throw new Error("AuthService has been disposed");
		}

		const deferred = createDeferred<void>();
		this.pendingSessionCommandDeferreds.add(deferred);
		this.sessionCommandRequestsSubject.next({
			kind: "logout",
			source,
			deferred,
		});
		await deferred.promise;
	}

	getSelectedSessionSnapshot(): AuthSourceSessionView | null {
		if (this.currentSettings === null) {
			return null;
		}

		const selectedAuthSource = this.currentSettings.selectedAuthSource;
		if (!selectedAuthSource) {
			return null;
		}

		return this.store.get(this.sessionsAtom)[selectedAuthSource] ?? null;
	}

	getUsableAuthorizationHeaderSnapshot(): string | null {
		const session = this.getSelectedSessionSnapshot();
		if (!session) {
			return null;
		}

		return hasUsableAuthorizationHeader(session.authorizationHeader)
			? session.authorizationHeader
			: null;
	}

	isAuthenticatedSnapshot(): boolean {
		const session = this.getSelectedSessionSnapshot();
		return (
			session?.status === AuthSourceSessionStatus.Authenticated &&
			hasUsableAuthorizationHeader(session.authorizationHeader)
		);
	}

	private isClosed(): boolean {
		return this.disposed || this.destroyRef.isDestroyed();
	}

	private async synchronizeEnabledSourcesNow(): Promise<void> {
		await this.pendingSettingsReconciliation;
		const currentSettings = this.currentSettings;
		if (
			currentSettings === null ||
			!isAppCoreClientSettingsConfigured(currentSettings)
		) {
			this.applySessions({});
			return;
		}

		await Promise.all(
			currentSettings.enabledAuthSources.map((source) =>
				this.synchronizeSource(source),
			),
		);
	}

	private async synchronizeSelectedSourceNow(): Promise<void> {
		await this.pendingSettingsReconciliation;
		const currentSettings = this.currentSettings;
		if (
			currentSettings === null ||
			!isAppCoreClientSettingsConfigured(currentSettings)
		) {
			this.applySessions({});
			return;
		}

		const selectedAuthSource = currentSettings.selectedAuthSource;
		if (
			!selectedAuthSource ||
			!currentSettings.enabledAuthSources.includes(selectedAuthSource)
		) {
			return;
		}

		await this.synchronizeSource(selectedAuthSource);
	}

	private async runSessionCommand(
		request: SessionCommandRequest,
	): Promise<void> {
		if (request.kind === "login") {
			await this.loginNow(request.source);
			return;
		}

		await this.logoutNow(request.source);
	}

	private async loginNow(source: string): Promise<void> {
		await this.pendingSettingsReconciliation;
		const currentSettings = this.currentSettings;
		if (
			this.isClosed() ||
			currentSettings === null ||
			!isAppCoreClientSettingsConfigured(currentSettings) ||
			!currentSettings.enabledAuthSources.includes(source)
		) {
			if (this.isClosed()) {
				throw new Error("AuthService has been disposed");
			}
			return;
		}

		const handle = this.ensureHandle(source);
		this.upsertSession(source, {
			...this.deriveSessionView(source),
			status: AuthSourceSessionStatus.Authenticating,
			subject: null,
			authorizationHeader: null,
			message: null,
		});
		handle.client.login();
	}

	private async logoutNow(source: string): Promise<void> {
		await this.pendingSettingsReconciliation;
		if (this.isClosed()) {
			throw new Error("AuthService has been disposed");
		}

		const handle = this.handles.get(source);
		if (!handle) {
			return;
		}

		await handle.client.logout();
		if (this.isClosed() || this.handles.get(source) !== handle) {
			if (this.isClosed()) {
				throw new Error("AuthService has been disposed");
			}
			return;
		}
		this.upsertSession(source, {
			...this.deriveSessionView(source),
			status: AuthSourceSessionStatus.Unauthenticated,
			subject: null,
			authorizationHeader: null,
			message: null,
		});
	}

	private finalizeDispose(): void {
		if (this.disposed) {
			return;
		}

		this.disposed = true;
		for (const deferred of this.pendingSessionCommandDeferreds) {
			deferred.reject(new Error("AuthService has been disposed"));
		}
		this.pendingSessionCommandDeferreds.clear();
		for (const deferred of this.pendingSynchronizationDeferreds) {
			deferred.reject(new Error("AuthService has been disposed"));
		}
		this.pendingSynchronizationDeferreds.clear();
		this.pendingSourceSynchronizations.clear();
		this.store.set(this.writableSynchronizingSourcesAtom, {});
		this.synchronizingSourcesSubject.next({});
		this.sessionCommandRequestsSubject.complete();
		this.synchronizeEnabledSourcesRequestsSubject.complete();
		this.synchronizeSelectedSourceRequestsSubject.complete();
		this.synchronizingSourcesSubject.complete();
		this.sessionsSubject.complete();
		for (const source of Array.from(this.handles.keys())) {
			this.disposeHandle(source);
		}
	}

	private synchronizeSource(source: string): Promise<void> {
		const existing = this.pendingSourceSynchronizations.get(source);
		if (existing) {
			return existing;
		}

		const synchronization = this.performSourceSynchronization(source).finally(
			() => {
				if (
					this.pendingSourceSynchronizations.get(source) === synchronization
				) {
					this.pendingSourceSynchronizations.delete(source);
					this.setSourceSynchronizing(source, false);
				}
			},
		);

		this.pendingSourceSynchronizations.set(source, synchronization);
		this.setSourceSynchronizing(source, true);
		if (!this.store.get(this.sessionsAtom)[source]) {
			this.upsertSession(source, this.createUnknownSessionView(source));
		}
		return synchronization;
	}

	private async performSourceSynchronization(source: string): Promise<void> {
		const currentSettings = this.currentSettings;
		if (
			currentSettings === null ||
			!isAppCoreClientSettingsConfigured(currentSettings) ||
			!currentSettings.enabledAuthSources.includes(source)
		) {
			return;
		}

		const handle = this.ensureHandle(source);
		try {
			await handle.client.ensureReady();
			if (!this.isCurrentHandle(source, handle)) {
				return;
			}

			this.setSourceSynchronizing(source, false);
			this.upsertSession(source, {
				...this.deriveSessionView(source),
				message: null,
			});
		} catch (error) {
			if (!this.isCurrentHandle(source, handle)) {
				return;
			}

			this.setSourceSynchronizing(source, false);
			this.upsertSession(source, {
				...this.deriveSessionView(source),
				status: AuthSourceSessionStatus.Error,
				subject: null,
				authorizationHeader: null,
				message: error instanceof Error ? error.message : String(error),
			});
		}
	}

	private ensureHandle(source: string): AppCoreAuthClientHandle {
		const existing = this.handles.get(source);
		if (existing) {
			return existing;
		}

		if (this.currentSettings === null) {
			throw new Error("AuthService settings are not ready");
		}

		const handle = this.clientFactory.createClient({
			source,
			settings: this.currentSettings,
		});
		this.handles.set(source, handle);
		return handle;
	}

	private createUnknownSessionView(source: string): AuthSourceSessionView {
		return {
			source,
			displayName: this.resolveSourceDisplayName(source),
			status: AuthSourceSessionStatus.Unknown,
			subject: null,
			message: null,
			authorizationHeader: null,
		};
	}

	private resolveSourceDisplayName(
		source: string,
		existing: AuthSourceSessionView | null = null,
	): string {
		return (
			this.currentEndpointSnapshot?.meta?.oidcSources.find(
				(entry) => entry.source === source,
			)?.displayName ??
			existing?.displayName ??
			source
		);
	}

	private deriveSessionView(
		source: string,
		existing: AuthSourceSessionView | null = this.store.get(this.sessionsAtom)[
			source
		] ?? null,
	): AuthSourceSessionView {
		const displayName = this.resolveSourceDisplayName(source, existing);
		const handle = this.handles.get(source);
		const synchronizing = this.isSourceSynchronizing(source);

		if (!handle) {
			if (!existing) {
				return {
					source,
					displayName,
					status: AuthSourceSessionStatus.Unknown,
					subject: null,
					message: null,
					authorizationHeader: null,
				};
			}

			return existing.displayName === displayName
				? existing
				: { ...existing, displayName };
		}

		const header = handle.client.authorizationHeader();
		const snapshot = handle.client.authSnapshot();
		const authenticated =
			hasUsableAuthorizationHeader(header) && snapshot !== null;

		return {
			source,
			displayName,
			status: authenticated
				? AuthSourceSessionStatus.Authenticated
				: existing?.status === AuthSourceSessionStatus.Authenticating ||
						existing?.status === AuthSourceSessionStatus.Error ||
						(synchronizing &&
							existing?.status === AuthSourceSessionStatus.Unknown)
					? existing.status
					: AuthSourceSessionStatus.Unauthenticated,
			subject: authenticated ? readSubject(snapshot) : null,
			message: existing?.message ?? null,
			authorizationHeader: authenticated ? header : null,
		};
	}

	private applySessions(next: Record<string, AuthSourceSessionView>) {
		const currentSettings = this.currentSettings;
		if (currentSettings === null) {
			return;
		}

		const filtered = Object.fromEntries(
			Object.entries(next)
				.filter(([source]) =>
					currentSettings.enabledAuthSources.includes(source),
				)
				.map(([source, session]) => [
					source,
					this.deriveSessionView(source, session),
				]),
		) as Record<string, AuthSourceSessionView>;

		if (areSessionsEqual(this.store.get(this.sessionsAtom), filtered)) {
			return;
		}

		this.store.set(this.writableSessionsAtom, filtered);
		this.sessionsSubject.next(filtered);
	}

	private upsertSession(source: string, session: AuthSourceSessionView) {
		this.applySessions({
			...this.store.get(this.sessionsAtom),
			[source]: session,
		});
	}

	private refreshSessionViews() {
		const next = Object.fromEntries(
			Object.entries(this.store.get(this.sessionsAtom)).map(
				([source, session]) => [
					source,
					this.deriveSessionView(source, session),
				],
			),
		) as Record<string, AuthSourceSessionView>;

		this.applySessions(next);
	}

	private isSourceSynchronizing(source: string): boolean {
		return this.store.get(this.synchronizingSourcesAtom)[source] === true;
	}

	private setSourceSynchronizing(source: string, synchronizing: boolean): void {
		const current = this.store.get(this.synchronizingSourcesAtom);
		if (synchronizing) {
			if (current[source] === true) {
				return;
			}
			const next: Record<string, true> = {
				...current,
				[source]: true,
			};
			this.store.set(this.writableSynchronizingSourcesAtom, next);
			this.synchronizingSourcesSubject.next(next);
			return;
		}

		if (!(source in current)) {
			return;
		}

		const next: Record<string, true> = { ...current };
		delete next[source];
		this.store.set(this.writableSynchronizingSourcesAtom, next);
		this.synchronizingSourcesSubject.next(next);
	}

	private forgetSourceSynchronization(source: string): void {
		this.pendingSourceSynchronizations.delete(source);
		this.setSourceSynchronizing(source, false);
	}

	private isCurrentHandle(
		source: string,
		handle: AppCoreAuthClientHandle,
	): boolean {
		return (
			this.handles.get(source) === handle &&
			this.currentSettings?.enabledAuthSources.includes(source) === true
		);
	}

	private async reconcileSettings(
		nextSettings: ClientSettingsV1,
	): Promise<void> {
		const previousSettings = this.currentSettings;
		if (previousSettings === null) {
			this.currentSettings = nextSettings;
			return;
		}

		this.currentSettings = nextSettings;
		const apiBaseUrlChanged =
			previousSettings.apiBaseUrl !== nextSettings.apiBaseUrl;
		const removedSources = previousSettings.enabledAuthSources.filter(
			(source) => !nextSettings.enabledAuthSources.includes(source),
		);

		if (apiBaseUrlChanged) {
			for (const source of new Set([
				...this.handles.keys(),
				...this.pendingSourceSynchronizations.keys(),
			])) {
				this.forgetSourceSynchronization(source);
				await this.clearHandle(source);
			}
			this.applySessions({});
			return;
		}

		for (const source of removedSources) {
			this.forgetSourceSynchronization(source);
			await this.clearHandle(source);
		}

		const nextSessions = { ...this.store.get(this.sessionsAtom) };
		for (const source of removedSources) {
			delete nextSessions[source];
		}
		this.applySessions(nextSessions);
	}

	private async clearHandle(source: string): Promise<void> {
		const handle = this.handles.get(source);
		if (!handle) {
			return;
		}

		try {
			await handle.client.logout();
		} finally {
			this.disposeHandle(source);
		}
	}

	private disposeHandle(source: string) {
		const handle = this.handles.get(source);
		if (!handle) {
			return;
		}

		handle.dispose?.();
		this.handles.delete(source);
	}
}

export function createAuthServiceInContext(injector: Injector): AuthService {
	return runInInjectionContext(injector, () => new AuthService());
}

export function provideAuthService(): FactoryProvider {
	return {
		provide: APP_CORE_AUTH_SERVICE,
		useFactory: (injector: Injector) => createAuthServiceInContext(injector),
		deps: [Injector],
	};
}

async function initializeAuth(
	authService: AuthService,
	settingsService: SettingsService,
): Promise<void> {
	await settingsService.whenSettingsReady();
	authService.startSessionSynchronization();
	await authService.waitForSelectedSessionSynchronization();
}

export function provideAuth(options: ProvideAuthOptions = {}): Provider[] {
	const providers: Provider[] = [];

	if (options.initialSessions) {
		providers.push({
			provide: APP_CORE_INITIAL_AUTH_SESSIONS,
			useValue: options.initialSessions,
		});
	}

	providers.push(provideAuthService());

	if (options.startOnInitialize !== false) {
		providers.push(
			provideAppInitializer(() => {
				const authService = inject<AuthService>(APP_CORE_AUTH_SERVICE);
				const settingsService = inject<SettingsService>(
					APP_CORE_SETTINGS_SERVICE,
				);
				return initializeAuth(authService, settingsService);
			}),
		);
	}

	return providers;
}

function readSubject(snapshot: unknown): string | null {
	if (!snapshot || typeof snapshot !== "object") {
		return null;
	}

	const metadata = (
		snapshot as { metadata?: { principal?: { subject?: unknown } } }
	).metadata;
	const subject = metadata?.principal?.subject;
	return typeof subject === "string" ? subject : null;
}
