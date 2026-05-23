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
	catchError,
	concatMap,
	defaultIfEmpty,
	defer,
	distinctUntilChanged,
	firstValueFrom,
	from,
	map,
	type Observable,
	of,
	Subject,
	share,
	takeUntil,
	throwIfEmpty,
} from "rxjs";
import { type InitializerType, initializedToObservable } from "../app";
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
import {
	concatCommand,
	dispatchLocalCommand$,
	type ICommand,
	unwrapCommandResponse,
} from "../utils/rx/command";
import { createPeekableReplaySubject } from "../utils/rx/peekable-replay-subject";
import {
	areEndpointsSnapshotsEqual,
	createInitialEndpointsSnapshot,
	type EndpointsSnapshot,
	isEndpointsSnapshotAvailable,
} from "./utils";

export type AppCoreEndpointsInitializerFn = InitializerType<
	EndpointsSnapshot | null | undefined
>;
export type AppCoreEndpointsInitializer = AppCoreEndpointsInitializerFn;

export interface EndpointsInitializationRequest {
	initializer?: AppCoreEndpointsInitializer;
	refreshOnInitialize?: boolean;
}

export interface ProvideEndpointsOptions
	extends EndpointsInitializationRequest {
	fetchImpl?: typeof fetch;
}

export const APP_CORE_FETCH = new InjectionToken<typeof fetch>(
	"APP_CORE_FETCH",
);

export const APP_CORE_ENDPOINTS_SERVICE = new InjectionToken<EndpointsService>(
	"APP_CORE_ENDPOINTS_SERVICE",
);

type RefreshServerMetaCommand = ICommand<undefined>;

export class EndpointsService {
	private readonly destroyRef = inject(APP_CORE_DESTROY_REF);
	private readonly settingsService = inject<SettingsService>(
		APP_CORE_SETTINGS_SERVICE,
	);
	private readonly fetchImpl =
		inject(APP_CORE_FETCH, { optional: true }) ?? fetch;
	private readonly destroy$ = this.destroyRef.destroyed$;
	readonly init$ = new Subject<EndpointsInitializationRequest | undefined>();
	private readonly refreshRequestsSubject =
		new Subject<RefreshServerMetaCommand>();
	private readonly refreshResponses$ = this.refreshRequestsSubject.pipe(
		concatCommand(() => this._refreshServerMetaNow()),
		takeUntil(this.destroy$),
		share(),
	);
	private readonly snapshotSubject =
		createPeekableReplaySubject<EndpointsSnapshot>(1);
	private readonly lastAvailableSnapshotSubject =
		createPeekableReplaySubject<EndpointsSnapshot | null>(1);
	readonly store = createStore();
	readonly snapshot$ = this.snapshotSubject.observable;
	readonly lastAvailableSnapshot$ =
		this.lastAvailableSnapshotSubject.observable;
	readonly snapshotAtom = atomWithObservable(() => this.snapshot$, {
		initialValue: createInitialEndpointsSnapshot(""),
	});
	readonly lastAvailableSnapshotAtom = atomWithObservable(
		() => this.lastAvailableSnapshot$,
		{
			initialValue: null,
		},
	);
	readonly apiBaseUrlAtom = atom((get) => get(this.snapshotAtom).apiBaseUrl);
	readonly metaAtom = atom((get) => get(this.snapshotAtom).meta);
	readonly connectionStatusAtom = atom(
		(get) => get(this.snapshotAtom).connectionStatus,
	);
	readonly connectionMessageAtom = atom(
		(get) => get(this.snapshotAtom).connectionMessage,
	);

	constructor() {
		this.init$
			.pipe(
				concatMap((request) => this.createInitialization$(request)),
				takeUntil(this.destroy$),
			)
			.subscribe();

		this.settingsService.settings$
			.pipe(
				map((settings) => settings.apiBaseUrl.trim()),
				distinctUntilChanged(),
				takeUntil(this.destroy$),
			)
			.subscribe((apiBaseUrl) => {
				this._applySavedApiBaseUrl(apiBaseUrl);
			});

		this.destroyRef.onDestroy(() => {
			this.refreshRequestsSubject.complete();
			this.snapshotSubject.complete();
			this.lastAvailableSnapshotSubject.complete();
		});
	}

	refreshServerMeta$(): Observable<ClientMeta | null> {
		return defer(async () => {
			await this._waitForSavedSnapshot();
		}).pipe(
			concatMap(() =>
				dispatchLocalCommand$({
					requests$: this.refreshRequestsSubject,
					responses$: this.refreshResponses$,
					payload: undefined,
				}).pipe(
					takeUntil(this.destroy$),
					throwIfEmpty(() => new Error("EndpointsService has been disposed")),
					map(unwrapCommandResponse),
				),
			),
		);
	}

	probeServerMeta$(apiBaseUrl: string): Observable<EndpointsSnapshot> {
		return defer(() => from(this._probeServerMeta(apiBaseUrl)));
	}

	commitProbedSnapshot$(snapshot: EndpointsSnapshot): Observable<boolean> {
		return defer(async () => {
			await this._waitForSavedSnapshot();

			return this._commitProbedSnapshot(snapshot);
		});
	}

	private async _probeServerMeta(
		apiBaseUrl: string,
	): Promise<EndpointsSnapshot> {
		const normalizedApiBaseUrl = apiBaseUrl.trim();
		if (!normalizedApiBaseUrl) {
			return createInitialEndpointsSnapshot("");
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

	private _hasSavedSnapshot(): boolean {
		return this.snapshotSubject._internal.hasValue();
	}

	private _getCurrentSnapshot(): EndpointsSnapshot {
		return this.snapshotSubject._internal.peek();
	}

	private _hasLastAvailableSnapshot(): boolean {
		return this.lastAvailableSnapshotSubject._internal.hasValue();
	}

	private _applyLastAvailableSnapshot(
		snapshot: EndpointsSnapshot | null,
	): void {
		const currentState =
			this.lastAvailableSnapshotSubject._internal.peekState();
		if (currentState.hasValue && currentState.value === snapshot) {
			return;
		}
		if (
			currentState.hasValue &&
			currentState.value !== null &&
			snapshot !== null &&
			areEndpointsSnapshotsEqual(currentState.value, snapshot)
		) {
			return;
		}

		this.lastAvailableSnapshotSubject.next(snapshot);
	}

	private async _waitForSavedSnapshot(): Promise<EndpointsSnapshot> {
		if (this._hasSavedSnapshot()) {
			return this._getCurrentSnapshot();
		}

		return firstValueFrom(
			this.snapshot$.pipe(
				takeUntil(this.destroy$),
				throwIfEmpty(() => new Error("EndpointsService has been disposed")),
			),
		);
	}

	private async _refreshAfterSettingsReady(): Promise<void> {
		await this.settingsService.whenSettingsReady();

		await firstValueFrom(this.refreshServerMeta$());
	}

	private async _refreshServerMetaNow(): Promise<ClientMeta | null> {
		const apiBaseUrl = this._getCurrentSnapshot().apiBaseUrl.trim();
		if (!apiBaseUrl) {
			this._applySnapshot(createInitialEndpointsSnapshot(""));
			return null;
		}

		const checkingSnapshot: EndpointsSnapshot = {
			...this._getCurrentSnapshot(),
			apiBaseUrl,
			connectionStatus: "checking",
			connectionMessage: null,
		};
		this._applySnapshot(checkingSnapshot);

		const probedSnapshot = await this._probeServerMeta(apiBaseUrl);
		this._commitProbedSnapshot(probedSnapshot);
		return isEndpointsSnapshotAvailable(probedSnapshot)
			? probedSnapshot.meta
			: null;
	}

	private _commitProbedSnapshot(snapshot: EndpointsSnapshot): boolean {
		const savedApiBaseUrl = this._getCurrentSnapshot().apiBaseUrl.trim();
		if (snapshot.apiBaseUrl !== savedApiBaseUrl) {
			return false;
		}

		this._applySnapshot(snapshot);
		return true;
	}

	private _applySavedApiBaseUrl(apiBaseUrl: string) {
		if (
			this._hasSavedSnapshot() &&
			this._getCurrentSnapshot().apiBaseUrl === apiBaseUrl
		) {
			return;
		}

		this._applySnapshot(createInitialEndpointsSnapshot(apiBaseUrl));
	}

	private applyExternalSnapshot(snapshot: EndpointsSnapshot): void {
		this._applySnapshot({
			...snapshot,
			apiBaseUrl: snapshot.apiBaseUrl.trim(),
		});
	}

	private _applySnapshot(snapshot: EndpointsSnapshot) {
		if (
			this._hasSavedSnapshot() &&
			areEndpointsSnapshotsEqual(this._getCurrentSnapshot(), snapshot)
		) {
			return;
		}
		this.snapshotSubject.next(snapshot);
		if (isEndpointsSnapshotAvailable(snapshot)) {
			this._applyLastAvailableSnapshot(snapshot);
		}
	}

	private resolveInitializationSnapshot(
		data: EndpointsSnapshot | null | undefined,
	): EndpointsSnapshot {
		const currentState = this.snapshotSubject._internal.peekState();
		return (
			data ??
			(currentState.hasValue ? currentState.value : undefined) ??
			createInitialEndpointsSnapshot("")
		);
	}

	private createInitialization$(
		request?: EndpointsInitializationRequest,
	): Observable<void> {
		const refreshOnInitialize = request?.refreshOnInitialize !== false;

		return initializedToObservable(request?.initializer?.()).pipe(
			takeUntil(this.destroy$),
			defaultIfEmpty(undefined),
			concatMap((data) => {
				const snapshot = this.resolveInitializationSnapshot(data);
				this.applyExternalSnapshot(snapshot);
				if (!this._hasLastAvailableSnapshot()) {
					this._applyLastAvailableSnapshot(
						isEndpointsSnapshotAvailable(snapshot) ? snapshot : null,
					);
				}
				if (!refreshOnInitialize) {
					return of(undefined);
				}
				return from(this._refreshAfterSettingsReady()).pipe(
					map(() => undefined),
				);
			}),
			catchError(() => of(undefined)),
		);
	}
}

export type { EndpointsSnapshot } from "./utils";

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

	providers.push(provideEndpointsService());
	providers.push(
		provideAppInitializer(() => {
			const service = inject<EndpointsService>(APP_CORE_ENDPOINTS_SERVICE);
			service.init$.next({
				initializer: options.initializer,
				refreshOnInitialize: options.refreshOnInitialize,
			});
		}),
	);

	return providers;
}
