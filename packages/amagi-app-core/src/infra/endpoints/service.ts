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
	type ClientMeta,
	ConnectionStatus,
	fetchClientMeta,
} from "../auth/client-meta";
import {
	APP_CORE_SETTINGS_SERVICE,
	type SettingsService,
} from "../settings/service";

export interface EndpointsSnapshot {
	apiBaseUrl: string;
	meta: ClientMeta | null;
	connectionStatus: ConnectionStatus;
	connectionMessage: string | null;
}

export type EndpointsServiceListener = (snapshot: EndpointsSnapshot) => void;

export interface ProvideEndpointsOptions {
	fetchImpl?: typeof fetch;
	initialSnapshot?: EndpointsSnapshot;
	refreshOnInitialize?: boolean;
}

export const APP_CORE_FETCH = new InjectionToken<typeof fetch>(
	"APP_CORE_FETCH",
);

export const APP_CORE_INITIAL_ENDPOINTS_SNAPSHOT =
	new InjectionToken<EndpointsSnapshot>("APP_CORE_INITIAL_ENDPOINTS_SNAPSHOT");

export const APP_CORE_ENDPOINTS_SERVICE = new InjectionToken<EndpointsService>(
	"APP_CORE_ENDPOINTS_SERVICE",
);

function createInitialSnapshot(apiBaseUrl: string): EndpointsSnapshot {
	return {
		apiBaseUrl: apiBaseUrl.trim(),
		meta: null,
		connectionStatus: ConnectionStatus.Unknown,
		connectionMessage: null,
	};
}

function areEndpointsSnapshotsEqual(
	left: EndpointsSnapshot,
	right: EndpointsSnapshot,
): boolean {
	return (
		left.apiBaseUrl === right.apiBaseUrl &&
		left.meta === right.meta &&
		left.connectionStatus === right.connectionStatus &&
		left.connectionMessage === right.connectionMessage
	);
}

interface Deferred<T> {
	promise: Promise<T>;
	resolve(value: T | PromiseLike<T>): void;
	reject(reason?: unknown): void;
}

interface RefreshServerMetaRequest {
	deferred: Deferred<ClientMeta | null>;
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

export class EndpointsService {
	private readonly destroyRef = inject(APP_CORE_DESTROY_REF);
	private readonly settingsService = inject<SettingsService>(
		APP_CORE_SETTINGS_SERVICE,
	);
	private readonly fetchImpl =
		inject(APP_CORE_FETCH, { optional: true }) ?? fetch;
	private readonly initialSnapshot = inject(
		APP_CORE_INITIAL_ENDPOINTS_SNAPSHOT,
		{
			optional: true,
		},
	);
	private readonly listeners = new Set<EndpointsServiceListener>();
	private readonly initialSavedSnapshot =
		this.initialSnapshot ?? createInitialSnapshot("");
	private readonly initialLastAvailableSnapshot =
		this.initialSnapshot?.connectionStatus === ConnectionStatus.Reachable &&
		this.initialSnapshot.meta !== null
			? this.initialSnapshot
			: null;
	private readonly destroy$ = this.destroyRef.destroyed$;
	private readonly refreshRequestsSubject =
		new Subject<RefreshServerMetaRequest>();
	private readonly pendingRefreshDeferreds = new Set<
		Deferred<ClientMeta | null>
	>();
	private readonly snapshotSubject = new BehaviorSubject<EndpointsSnapshot>(
		this.initialSavedSnapshot,
	);
	private readonly lastAvailableSnapshotSubject =
		new BehaviorSubject<EndpointsSnapshot | null>(
			this.initialLastAvailableSnapshot,
		);
	readonly store = createStore();
	private readonly writableSnapshotAtom = atom(this.initialSavedSnapshot);
	private readonly writableLastAvailableSnapshotAtom =
		atom<EndpointsSnapshot | null>(this.initialLastAvailableSnapshot);
	readonly snapshot$ = this.snapshotSubject.asObservable();
	readonly lastAvailableSnapshot$ =
		this.lastAvailableSnapshotSubject.asObservable();
	readonly snapshotBridgeAtom = atomWithObservable(() => this.snapshot$, {
		initialValue: this.initialSavedSnapshot,
	});
	readonly lastAvailableSnapshotBridgeAtom = atomWithObservable(
		() => this.lastAvailableSnapshot$,
		{
			initialValue: this.initialLastAvailableSnapshot,
		},
	);
	readonly snapshotAtom = atom((get) => get(this.writableSnapshotAtom));
	readonly lastAvailableSnapshotAtom = atom((get) =>
		get(this.writableLastAvailableSnapshotAtom),
	);
	readonly apiBaseUrlAtom = atom(
		(get) => get(this.writableSnapshotAtom).apiBaseUrl,
	);
	readonly metaAtom = atom((get) => get(this.writableSnapshotAtom).meta);
	readonly connectionStatusAtom = atom(
		(get) => get(this.writableSnapshotAtom).connectionStatus,
	);
	readonly connectionMessageAtom = atom(
		(get) => get(this.writableSnapshotAtom).connectionMessage,
	);
	private disposed = false;

	constructor() {
		this.settingsService.settings$
			.pipe(
				map((settings) => settings.apiBaseUrl.trim()),
				distinctUntilChanged(),
				takeUntil(this.destroy$),
			)
			.subscribe((apiBaseUrl) => {
				this.applySavedApiBaseUrl(apiBaseUrl);
			});

		this.refreshRequestsSubject
			.pipe(
				concatMap(({ deferred }) =>
					from(this.refreshServerMetaNow()).pipe(
						map((meta) => ({ deferred, meta })),
						catchError((error) => {
							this.pendingRefreshDeferreds.delete(deferred);
							deferred.reject(error);
							return EMPTY;
						}),
					),
				),
				takeUntil(this.destroy$),
			)
			.subscribe(({ deferred, meta }) => {
				this.pendingRefreshDeferreds.delete(deferred);
				deferred.resolve(meta);
			});

		this.destroyRef.onDestroy(() => {
			this.finalizeDispose();
		});
	}

	getSnapshot(): EndpointsSnapshot {
		return this.store.get(this.snapshotAtom);
	}

	subscribe(listener: EndpointsServiceListener): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	async refreshServerMeta(): Promise<ClientMeta | null> {
		if (this.isClosed()) {
			throw new Error("EndpointsService has been disposed");
		}

		const deferred = createDeferred<ClientMeta | null>();
		this.pendingRefreshDeferreds.add(deferred);
		this.refreshRequestsSubject.next({ deferred });
		return deferred.promise;
	}

	async probeServerMeta(apiBaseUrl: string): Promise<EndpointsSnapshot> {
		const normalizedApiBaseUrl = apiBaseUrl.trim();
		if (!normalizedApiBaseUrl) {
			return createInitialSnapshot("");
		}

		try {
			const meta = await fetchClientMeta({
				baseUrl: normalizedApiBaseUrl,
				fetchImpl: this.fetchImpl,
			});
			return {
				apiBaseUrl: normalizedApiBaseUrl,
				meta,
				connectionStatus: ConnectionStatus.Reachable,
				connectionMessage: null,
			};
		} catch (error) {
			return {
				apiBaseUrl: normalizedApiBaseUrl,
				meta: null,
				connectionStatus: ConnectionStatus.Unreachable,
				connectionMessage:
					error instanceof Error ? error.message : String(error),
			};
		}
	}

	applyProbedServerMeta(snapshot: EndpointsSnapshot): boolean {
		const savedApiBaseUrl = this.getSnapshot().apiBaseUrl.trim();
		if (snapshot.apiBaseUrl !== savedApiBaseUrl) {
			return false;
		}

		this.applySnapshot(snapshot);
		return true;
	}

	clearConnectionState(): void {
		const nextSnapshot = createInitialSnapshot(this.getSnapshot().apiBaseUrl);
		this.applySnapshot(nextSnapshot);
	}

	private isClosed(): boolean {
		return this.disposed || this.destroyRef.isDestroyed();
	}

	private async refreshServerMetaNow(): Promise<ClientMeta | null> {
		const apiBaseUrl = this.getSnapshot().apiBaseUrl.trim();
		if (!apiBaseUrl) {
			const clearedSnapshot = createInitialSnapshot("");
			this.applySnapshot(clearedSnapshot);
			return null;
		}

		const checkingSnapshot: EndpointsSnapshot = {
			...this.getSnapshot(),
			apiBaseUrl,
			connectionStatus: ConnectionStatus.Checking,
			connectionMessage: null,
		};
		this.applySnapshot(checkingSnapshot);

		const probedSnapshot = await this.probeServerMeta(apiBaseUrl);
		this.applyProbedServerMeta(probedSnapshot);
		return probedSnapshot.connectionStatus === ConnectionStatus.Reachable
			? probedSnapshot.meta
			: null;
	}

	private emit(snapshot: EndpointsSnapshot) {
		for (const listener of this.listeners) {
			listener(snapshot);
		}
	}

	private applySavedApiBaseUrl(apiBaseUrl: string) {
		if (this.getSnapshot().apiBaseUrl === apiBaseUrl) {
			return;
		}

		this.applySnapshot(createInitialSnapshot(apiBaseUrl));
	}

	private applySnapshot(snapshot: EndpointsSnapshot) {
		if (areEndpointsSnapshotsEqual(this.getSnapshot(), snapshot)) {
			return;
		}
		this.store.set(this.writableSnapshotAtom, snapshot);
		this.snapshotSubject.next(snapshot);
		if (
			snapshot.connectionStatus === ConnectionStatus.Reachable &&
			snapshot.meta !== null
		) {
			this.store.set(this.writableLastAvailableSnapshotAtom, snapshot);
			this.lastAvailableSnapshotSubject.next(snapshot);
		}
		this.emit(snapshot);
	}

	private finalizeDispose(): void {
		if (this.disposed) {
			return;
		}

		this.disposed = true;
		for (const deferred of this.pendingRefreshDeferreds) {
			deferred.reject(new Error("EndpointsService has been disposed"));
		}
		this.pendingRefreshDeferreds.clear();
		this.listeners.clear();
		this.refreshRequestsSubject.complete();
		this.snapshotSubject.complete();
		this.lastAvailableSnapshotSubject.complete();
	}
}

export function createEndpointsServiceInContext(
	injector: Injector,
): EndpointsService {
	return runInInjectionContext(injector, () => new EndpointsService());
}

export function provideEndpointsService(): FactoryProvider {
	return {
		provide: APP_CORE_ENDPOINTS_SERVICE,
		useFactory: (injector: Injector) =>
			createEndpointsServiceInContext(injector),
		deps: [Injector],
	};
}

async function initializeEndpoints(
	service: EndpointsService,
	settingsService: SettingsService,
): Promise<void> {
	await settingsService.whenSettingsReady();
	await service.refreshServerMeta();
}

export function provideEndpoints(
	options: ProvideEndpointsOptions = {},
): Provider[] {
	const providers: Provider[] = [];

	if (options.fetchImpl) {
		providers.push({
			provide: APP_CORE_FETCH,
			useValue: options.fetchImpl,
		});
	}

	if (options.initialSnapshot) {
		providers.push({
			provide: APP_CORE_INITIAL_ENDPOINTS_SNAPSHOT,
			useValue: options.initialSnapshot,
		});
	}

	providers.push(provideEndpointsService());

	if (options.refreshOnInitialize !== false) {
		providers.push(
			provideAppInitializer(() => {
				const service = inject<EndpointsService>(APP_CORE_ENDPOINTS_SERVICE);
				const settingsService = inject<SettingsService>(
					APP_CORE_SETTINGS_SERVICE,
				);
				return initializeEndpoints(service, settingsService);
			}),
		);
	}

	return providers;
}
