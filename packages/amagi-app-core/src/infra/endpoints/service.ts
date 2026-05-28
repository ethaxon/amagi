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
import { isEqual } from "es-toolkit";
import {
	concatMap,
	defer,
	distinctUntilChanged,
	filter,
	firstValueFrom,
	from,
	map,
	merge,
	type Observable,
	of,
	Subject,
	scan,
	share,
	shareReplay,
	takeLast,
	takeUntil,
	throwIfEmpty,
} from "rxjs";
import { APP_CORE_DESTROY_REF } from "../app/destroy-ref";
import { provideAppInitializer } from "../app/initializer";
import { APP_CORE_HTTP_SERVICE, type HttpService } from "../http";
import {
	APP_CORE_SETTINGS_SERVICE,
	type SettingsService,
} from "../settings/service";
import { makeSubjectAutoDisposable } from "../utils";
import {
	commandResponseData,
	dispatchLocalCommand$,
	type ICommand,
	isCommandDataResponse,
	switchCommand,
} from "../utils/rx/command";
import { PeekableReplaySubject } from "../utils/rx/peekable-replay-subject";
import { type ClientMeta, ConnectionStatus, fetchClientMeta } from "./core";
import {
	createInitialEndpointsSnapshot,
	type EndpointsSnapshot,
	isEndpointsSnapshotAvailable,
	normalizeEndpointsSnapshot,
} from "./utils";

export type ProvideEndpointsOptions = Record<string, never>;

export const APP_CORE_ENDPOINTS_SERVICE = new InjectionToken<EndpointsService>(
	"APP_CORE_ENDPOINTS_SERVICE",
);

interface RefreshServerMetaPayload {
	readonly apiBaseUrl: string;
}

type RefreshServerMetaCommand = ICommand<RefreshServerMetaPayload>;

type RefreshServerMetaData =
	| {
			kind: "snapshot-event";
			event: EndpointsSnapshotEvent;
	  }
	| {
			kind: "meta";
			meta: ClientMeta | null;
	  };

type EndpointsSnapshotEvent =
	| {
			kind: "saved-api-base-changed";
			apiBaseUrl: string;
	  }
	| {
			kind: "refresh-started";
			apiBaseUrl: string;
	  }
	| {
			kind: "refresh-completed";
			snapshot: EndpointsSnapshot;
	  }
	| {
			kind: "commit-probed-snapshot";
			snapshot: EndpointsSnapshot;
	  };

export class EndpointsService {
	private readonly destroyRef = inject(APP_CORE_DESTROY_REF);
	// Keep the init input for lifecycle symmetry with destroyRef/destroy$ even
	// though endpoint snapshot state is now fully derived from settings changes
	// plus explicit user actions such as refresh/check/commit.
	readonly init$ = makeSubjectAutoDisposable(
		new Subject<void>(),
		this.destroyRef,
	);
	private readonly settingsService = inject<SettingsService>(
		APP_CORE_SETTINGS_SERVICE,
	);
	private readonly httpService = inject<HttpService>(APP_CORE_HTTP_SERVICE);
	private readonly destroy$ = this.destroyRef.destroyed$;
	private readonly snapshotEventsSubject = makeSubjectAutoDisposable(
		new Subject<EndpointsSnapshotEvent>(),
		this.destroyRef,
	);
	private readonly refreshRequestsSubject = makeSubjectAutoDisposable(
		new Subject<RefreshServerMetaCommand>(),
		this.destroyRef,
	);
	private readonly refreshResponses$ = this.refreshRequestsSubject.pipe(
		switchCommand((command) =>
			this.createRefreshServerMetaFlow(command.payload),
		),
		takeUntil(this.destroy$),
		share(),
	);
	private readonly snapshotSubject = makeSubjectAutoDisposable(
		new PeekableReplaySubject<EndpointsSnapshot>(1),
		this.destroyRef,
	);
	private readonly savedApiBaseUrl$ = this.settingsService.settings$.pipe(
		map((settings) => settings.apiBaseUrl.trim()),
		distinctUntilChanged(),
		shareReplay({ bufferSize: 1, refCount: true }),
	);
	readonly store = createStore();
	readonly snapshot$ = merge(
		this.savedApiBaseUrl$.pipe(
			map(
				(apiBaseUrl): EndpointsSnapshotEvent => ({
					kind: "saved-api-base-changed",
					apiBaseUrl,
				}),
			),
		),
		this.refreshResponses$.pipe(
			filter(isCommandDataResponse),
			map((response) => response.data),
			filter(function isRefreshSnapshotEventData(data): data is Extract<
				RefreshServerMetaData,
				{ kind: "snapshot-event" }
			> {
				return data.kind === "snapshot-event";
			}),
			map((data) => data.event),
		),
		this.snapshotEventsSubject.asObservable(),
	).pipe(
		scan(function reduceEndpointsSnapshotEvent(
			previous: EndpointsSnapshot | undefined,
			event: EndpointsSnapshotEvent,
		): EndpointsSnapshot {
			switch (event.kind) {
				case "saved-api-base-changed": {
					if (previous && previous.apiBaseUrl === event.apiBaseUrl) {
						return previous;
					}

					return createInitialEndpointsSnapshot(event.apiBaseUrl);
				}

				case "refresh-started": {
					const current =
						previous ?? createInitialEndpointsSnapshot(event.apiBaseUrl);
					if (current.apiBaseUrl !== event.apiBaseUrl) {
						return current;
					}

					return {
						...current,
						connectionStatus: ConnectionStatus.Checking,
						connectionMessage: null,
					};
				}

				case "refresh-completed":
					return event.snapshot;

				case "commit-probed-snapshot":
					return event.snapshot;
			}
		}, undefined),
		filter((snapshot): snapshot is EndpointsSnapshot => snapshot !== undefined),
		distinctUntilChanged((left, right) => isEqual(left, right)),
		shareReplay({ bufferSize: 1, refCount: true }),
	);
	readonly lastAvailableSnapshot$ = this.snapshot$.pipe(
		scan(
			function resolveNextLastAvailableSnapshot(
				previous: EndpointsSnapshot | null,
				current: EndpointsSnapshot,
			): EndpointsSnapshot {
				if (previous === null) {
					return current;
				}

				if (current.apiBaseUrl !== previous.apiBaseUrl) {
					return current;
				}

				if (isEndpointsSnapshotAvailable(current)) {
					return current;
				}

				if (!isEndpointsSnapshotAvailable(previous)) {
					return current;
				}

				return previous;
			},
			null as EndpointsSnapshot | null,
		),
		distinctUntilChanged((left, right) => isEqual(left, right)),
		shareReplay({ bufferSize: 1, refCount: true }),
	);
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
		this.snapshot$.pipe(takeUntil(this.destroy$)).subscribe((snapshot) => {
			this.snapshotSubject.next(snapshot);
		});

		this.lastAvailableSnapshot$.pipe(takeUntil(this.destroy$)).subscribe();

		this.snapshot$
			.pipe(takeUntil(this.destroy$))
			.pipe(
				filter(
					(snapshot) => snapshot.connectionStatus === ConnectionStatus.Unknown,
				),
				map((snapshot) => snapshot.apiBaseUrl.trim()),
				filter((apiBaseUrl) => apiBaseUrl.length > 0),
				distinctUntilChanged(),
			)
			.subscribe((apiBaseUrl) => {
				void firstValueFrom(this.refreshServerMetaByApiBase$(apiBaseUrl)).catch(
					() => undefined,
				);
			});
	}

	refreshServerMeta$(): Observable<ClientMeta | null> {
		return defer(() => from(this.getSnapshotWhenReady())).pipe(
			map((snapshot) => snapshot.apiBaseUrl.trim()),
			concatMap((apiBaseUrl) => this.refreshServerMetaByApiBase$(apiBaseUrl)),
		);
	}

	private refreshServerMetaByApiBase$(
		apiBaseUrl: string,
	): Observable<ClientMeta | null> {
		return dispatchLocalCommand$({
			requests$: this.refreshRequestsSubject,
			responses$: this.refreshResponses$,
			payload: { apiBaseUrl },
		}).pipe(
			takeUntil(this.destroy$),
			commandResponseData(),
			filter(function isRefreshMetaData(data): data is Extract<
				RefreshServerMetaData,
				{ kind: "meta" }
			> {
				return data.kind === "meta";
			}),
			map((data) => data.meta),
			throwIfEmpty(() => new Error("EndpointsService has been disposed")),
			takeLast(1),
		);
	}

	probeServerMeta$(apiBaseUrl: string): Observable<EndpointsSnapshot> {
		return defer(() => from(this.probeServerMeta(apiBaseUrl)));
	}

	commitProbedSnapshot$(snapshot: EndpointsSnapshot): Observable<boolean> {
		return defer(() => {
			this.snapshotEventsSubject.next({
				kind: "commit-probed-snapshot",
				snapshot: normalizeEndpointsSnapshot(snapshot),
			});
			return of(true);
		});
	}

	private async probeServerMeta(
		apiBaseUrl: string,
	): Promise<EndpointsSnapshot> {
		const normalizedApiBaseUrl = apiBaseUrl.trim();
		if (!normalizedApiBaseUrl) {
			return createInitialEndpointsSnapshot("");
		}

		try {
			const meta = await fetchClientMeta({
				baseUrl: normalizedApiBaseUrl,
				httpService: this.httpService,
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

	// Safe wrapper around the synchronous peek escape hatch: return a ready
	// snapshot immediately or wait for the first saved snapshot to arrive.
	private async getSnapshotWhenReady(): Promise<EndpointsSnapshot> {
		const peekSavedSnapshot = this.snapshotSubject._internal.peekState();
		if (peekSavedSnapshot.hasValue) {
			return peekSavedSnapshot.value;
		}

		return firstValueFrom(
			this.snapshot$.pipe(
				takeUntil(this.destroy$),
				throwIfEmpty(() => new Error("EndpointsService has been disposed")),
			),
		);
	}

	private async *createRefreshServerMetaFlow(
		payload: RefreshServerMetaPayload,
	): AsyncGenerator<RefreshServerMetaData> {
		const apiBaseUrl = payload.apiBaseUrl.trim();
		if (!apiBaseUrl) {
			yield {
				kind: "meta",
				meta: null,
			};
			return;
		}

		yield {
			kind: "snapshot-event",
			event: {
				kind: "refresh-started",
				apiBaseUrl,
			},
		};

		const probedSnapshot = await this.probeServerMeta(apiBaseUrl);
		yield {
			kind: "snapshot-event",
			event: {
				kind: "refresh-completed",
				snapshot: normalizeEndpointsSnapshot(probedSnapshot),
			},
		};
		yield {
			kind: "meta",
			meta: isEndpointsSnapshotAvailable(probedSnapshot)
				? probedSnapshot.meta
				: null,
		};
	}
}

export type { EndpointsSnapshot } from "./utils";

export function provideEndpointsService(): FactoryProvider {
	return {
		provide: APP_CORE_ENDPOINTS_SERVICE,
		useFactory: (injector: Injector) =>
			runInInjectionContext(injector, () => new EndpointsService()),
		deps: [Injector],
	};
}

export function provideEndpoints(
	_options: ProvideEndpointsOptions = {},
): Provider[] {
	const providers: Provider[] = [];

	providers.push(provideEndpointsService());
	providers.push(
		provideAppInitializer(() => {
			const service = inject<EndpointsService>(APP_CORE_ENDPOINTS_SERVICE);
			service.init$.next();
		}),
	);

	return providers;
}
