import {
	combineLatest,
	concatMap,
	defer,
	filter,
	from,
	map,
	merge,
	type Observable,
	of,
	Subject,
	scan,
	share,
	take,
	takeLast,
	takeUntil,
	throwIfEmpty,
} from "rxjs";
import { type AppCoreDestroyRef, ScopedService } from "../app/destroy-ref";
import type { HttpService } from "../http";
import { normalizeSettingsApiBaseUrl } from "../settings";
import type { SettingsService } from "../settings/service";
import { makeSubjectAutoDisposable } from "../utils";
import { shareReplaySinceUntil } from "../utils/rx";
import {
	commandResponseData,
	dispatchLocalCommand$,
	type ICommand,
	isCommandDataResponse,
	switchCommand,
} from "../utils/rx/command";
import { PeekableReplaySubject } from "../utils/rx/peekable-replay-subject";
import {
	type ClientMeta,
	ConnectionStatus,
	createCheckingEndpointsSnapshot,
	createUnreachableEndpointsSnapshotWithEmptyApiBaseUrl,
	type DeterminedEndpointsSnapshot,
	type EndpointsSnapshot,
	fetchClientMeta,
	isEndpointsSnapshotDetermined,
	type ReachableEndpointsSnapshot,
} from "./core";

interface RefreshServerMetaPayload {
	readonly apiBaseUrl: string;
}

type RefreshServerMetaCommand = ICommand<RefreshServerMetaPayload>;

interface EndpointsDependencies {
	destroyRef: AppCoreDestroyRef;
	settingsService: SettingsService;
	httpService: HttpService;
}

export class EndpointsService extends ScopedService<EndpointsDependencies> {
	// Keep the init input for lifecycle symmetry with destroyRef/destroy$ even
	// though endpoint snapshot state is now fully derived from settings changes
	// plus explicit user actions such as refresh/check/commit.
	readonly init$ = makeSubjectAutoDisposable(
		new Subject<void>(),
		this.destroyRef,
	);

	private readonly destroy$ = this.destroyRef.destroyed$;
	private readonly commitProbedRequestsSubject = makeSubjectAutoDisposable(
		new Subject<ReachableEndpointsSnapshot>(),
		this.destroyRef,
	);
	private readonly refreshRequestsSubject = makeSubjectAutoDisposable(
		new Subject<RefreshServerMetaCommand>(),
		this.destroyRef,
	);
	private readonly refreshResponses$ = this.refreshRequestsSubject.pipe(
		switchCommand((command) => this.probeServerMeta(command.payload)),
		takeUntil(this.destroy$),
		share(),
	);
	private readonly snapshotSubject = makeSubjectAutoDisposable(
		new PeekableReplaySubject<EndpointsSnapshot>(1),
		this.destroyRef,
	);
	readonly snapshot$: Observable<EndpointsSnapshot> =
		this.snapshotSubject.asObservable();
	readonly lastDeterminedSnapshot$: Observable<DeterminedEndpointsSnapshot> =
		shareReplaySinceUntil(
			this.snapshot$.pipe(
				filter(
					(snapshot): snapshot is DeterminedEndpointsSnapshot =>
						snapshot?.connectionStatus === ConnectionStatus.Reachable ||
						snapshot?.connectionStatus === ConnectionStatus.Unreachable,
				),
			),
			this.destroy$,
			this.init$,
		);
	readonly lastAvailableSnapshot$ = shareReplaySinceUntil(
		this.lastDeterminedSnapshot$.pipe(
			scan(
				function resolveNextLastAvailableSnapshot(
					previous: DeterminedEndpointsSnapshot | null,
					current: DeterminedEndpointsSnapshot,
				): DeterminedEndpointsSnapshot {
					if (previous === null) {
						return current;
					}

					if (current.apiBaseUrl !== previous.apiBaseUrl) {
						return current;
					}

					if (current.connectionStatus === ConnectionStatus.Reachable) {
						return current;
					}

					if (previous.connectionStatus !== ConnectionStatus.Reachable) {
						return current;
					}

					return previous;
				},
				null as DeterminedEndpointsSnapshot | null,
			),
		),
		this.destroy$,
		this.init$,
	);

	constructor(deps: EndpointsDependencies) {
		super(deps);
		merge(
			this.commitProbedRequestsSubject,
			this.refreshResponses$.pipe(
				filter(isCommandDataResponse),
				map((response) => response.data),
			),
		)
			.pipe(takeUntil(this.destroy$))
			.subscribe((value) => {
				this.snapshotSubject.next(value);
			});

		combineLatest({
			apiBaseUrl: this.deps.settingsService.apiBaseUrl$,
			init: this.init$,
		})
			.pipe(
				map(({ apiBaseUrl }) => apiBaseUrl),
				take(1),
				takeUntil(this.destroy$),
			)
			.subscribe((apiBaseUrl) =>
				this.refreshRequestsSubject.next({ payload: { apiBaseUrl } }),
			);
	}

	refreshServerMetaWithCurrentApiBaseUrl$(): Observable<
		ClientMeta | undefined
	> {
		return defer(() =>
			this.lastDeterminedSnapshot$.pipe(
				take(1),
				throwIfEmpty(() => new Error("EndpointsService has been disposed")),
			),
		).pipe(
			map((snapshot) => snapshot.apiBaseUrl),
			concatMap((apiBaseUrl) => this._refreshServerMeta$(apiBaseUrl)),
		);
	}

	private _refreshServerMeta$(
		apiBaseUrl: string,
	): Observable<ClientMeta | undefined> {
		return dispatchLocalCommand$({
			requests$: this.refreshRequestsSubject,
			responses$: this.refreshResponses$,
			payload: { apiBaseUrl },
		}).pipe(
			takeUntil(this.destroy$),
			commandResponseData(),
			filter(isEndpointsSnapshotDetermined),
			map((data) => data.meta),
			throwIfEmpty(() => new Error("EndpointsService has been disposed")),
			takeLast(1),
		);
	}

	probeServerMeta$(apiBaseUrl: string): Observable<EndpointsSnapshot> {
		return defer(() =>
			from(
				this.probeServerMeta({
					apiBaseUrl,
				}),
			),
		);
	}

	commitProbedSnapshot$(
		snapshot: ReachableEndpointsSnapshot,
	): Observable<boolean> {
		return defer(() => {
			const normalizedApiBaseUrl = normalizeSettingsApiBaseUrl(
				snapshot.apiBaseUrl,
			);
			this.commitProbedRequestsSubject.next(
				normalizedApiBaseUrl === snapshot.apiBaseUrl
					? snapshot
					: {
							...snapshot,
							apiBaseUrl: normalizedApiBaseUrl,
						},
			);
			return of(true);
		});
	}

	private async *probeServerMeta(
		payload: RefreshServerMetaPayload,
	): AsyncGenerator<EndpointsSnapshot> {
		const normalizedApiBaseUrl = normalizeSettingsApiBaseUrl(
			payload.apiBaseUrl,
		);

		let determinedSnapshot: DeterminedEndpointsSnapshot;
		if (!normalizedApiBaseUrl) {
			determinedSnapshot =
				createUnreachableEndpointsSnapshotWithEmptyApiBaseUrl(
					normalizedApiBaseUrl,
				);
		} else {
			yield createCheckingEndpointsSnapshot(normalizedApiBaseUrl);

			try {
				const meta = await fetchClientMeta({
					baseUrl: normalizedApiBaseUrl,
					httpService: this.deps.httpService,
				});
				determinedSnapshot = {
					apiBaseUrl: normalizedApiBaseUrl,
					meta,
					connectionStatus: ConnectionStatus.Reachable,
				};
			} catch (error) {
				determinedSnapshot = {
					apiBaseUrl: normalizedApiBaseUrl,
					connectionStatus: ConnectionStatus.Unreachable,
					connectionMessage:
						error instanceof Error ? error.message : String(error),
				};
			}
		}
		return yield determinedSnapshot;
	}
}
