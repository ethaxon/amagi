import {
	type Command,
	CommandResponseType,
	commandResponseData,
	dispatchCommandLocallyToStream,
	switchCommand,
} from "@securitydept/client/rx";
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
import {
	makeSubjectAutoDisposable,
	shareReplaySinceUntil,
} from "../rxjs/lifetime";
import { PeekableReplaySubject } from "../rxjs/peekable-replay-subject";
import type { SettingsService } from "../settings/service";
import { type ClientMeta, fetchClientMeta } from "./client-meta";
import { normalizeApiBaseUrl } from "./settings";
import {
	type ConnectionSnapshot,
	ConnectionStatus,
	createCheckingConnectionSnapshot,
	createUnreachableConnectionSnapshotWithEmptyApiBaseUrl,
	type DeterminedConnectionSnapshot,
	isConnectionSnapshotDetermined,
	type ReachableConnectionSnapshot,
} from "./snapshot";

interface RefreshServerMetaPayload {
	readonly apiBaseUrl: string;
}

type RefreshServerMetaCommand = Command<RefreshServerMetaPayload>;

interface ServerConnectionDependencies {
	destroyRef: AppCoreDestroyRef;
	settingsService: SettingsService;
	httpService: HttpService;
}

export class ServerConnectionService extends ScopedService<ServerConnectionDependencies> {
	// Start replaying snapshots before the first probe can publish a result.
	readonly init$ = makeSubjectAutoDisposable(
		new Subject<void>(),
		this.destroyRef,
	);

	private readonly destroy$ = this.destroyRef.destroyed$;
	private readonly commitProbedRequestsSubject = makeSubjectAutoDisposable(
		new Subject<ReachableConnectionSnapshot>(),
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
		new PeekableReplaySubject<ConnectionSnapshot>(1),
		this.destroyRef,
	);
	readonly snapshot$: Observable<ConnectionSnapshot> =
		this.snapshotSubject.asObservable();
	readonly lastDeterminedSnapshot$: Observable<DeterminedConnectionSnapshot> =
		shareReplaySinceUntil(
			this.snapshot$.pipe(
				filter(
					(snapshot): snapshot is DeterminedConnectionSnapshot =>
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
					previous: DeterminedConnectionSnapshot | null,
					current: DeterminedConnectionSnapshot,
				): DeterminedConnectionSnapshot {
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
				null as DeterminedConnectionSnapshot | null,
			),
		),
		this.destroy$,
		this.init$,
	);

	constructor(deps: ServerConnectionDependencies) {
		super(deps);
		merge(
			this.commitProbedRequestsSubject,
			this.refreshResponses$.pipe(
				filter((response) => response.type === CommandResponseType.Data),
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
				throwIfEmpty(
					() => new Error("ServerConnectionService has been disposed"),
				),
			),
		).pipe(
			map((snapshot) => snapshot.apiBaseUrl),
			concatMap((apiBaseUrl) => this._refreshServerMeta$(apiBaseUrl)),
		);
	}

	private _refreshServerMeta$(
		apiBaseUrl: string,
	): Observable<ClientMeta | undefined> {
		return dispatchCommandLocallyToStream({
			requestStream: this.refreshRequestsSubject,
			responseStream: this.refreshResponses$,
			payload: { apiBaseUrl },
		}).pipe(
			takeUntil(this.destroy$),
			commandResponseData(),
			filter(isConnectionSnapshotDetermined),
			map((data) => data.meta),
			throwIfEmpty(
				() => new Error("ServerConnectionService has been disposed"),
			),
			takeLast(1),
		);
	}

	probeServerMeta$(apiBaseUrl: string): Observable<ConnectionSnapshot> {
		return defer(() =>
			from(
				this.probeServerMeta({
					apiBaseUrl,
				}),
			),
		);
	}

	commitProbedSnapshot$(
		snapshot: ReachableConnectionSnapshot,
	): Observable<boolean> {
		return defer(() => {
			const normalizedApiBaseUrl = normalizeApiBaseUrl(snapshot.apiBaseUrl);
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
	): AsyncGenerator<ConnectionSnapshot> {
		const normalizedApiBaseUrl = normalizeApiBaseUrl(payload.apiBaseUrl);

		let determinedSnapshot: DeterminedConnectionSnapshot;
		if (!normalizedApiBaseUrl) {
			determinedSnapshot =
				createUnreachableConnectionSnapshotWithEmptyApiBaseUrl(
					normalizedApiBaseUrl,
				);
		} else {
			yield createCheckingConnectionSnapshot(normalizedApiBaseUrl);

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
