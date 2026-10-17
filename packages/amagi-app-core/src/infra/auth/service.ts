import {
	createFoundationEnvironment,
	ResourceStatus,
} from "@securitydept/client";
import { TokenSetClientRegistry } from "@securitydept/token-set-context-client/registry";
import { isEqual } from "es-toolkit";
import {
	combineLatest,
	concatMap,
	distinctUntilChanged,
	filter,
	firstValueFrom,
	from,
	map,
	type Observable,
	of,
	Subject,
	share,
	shareReplay,
	switchMap,
	take,
	takeUntil,
	throwIfEmpty,
} from "rxjs";
import { type AppCoreDestroyRef, ScopedService } from "../app/destroy-ref";
import {
	ConnectionStatus,
	type EndpointsSnapshot,
	isReachableEndpointsSnapshot,
} from "../endpoints/core";
import type { EndpointsService } from "../endpoints/service";
import type { ClientSettingsV1 } from "../settings/core";
import { normalizeSettingsApiBaseUrl } from "../settings/core";
import type { SettingsService } from "../settings/service";
import { isAppCoreClientSettingsConfigured } from "../settings/utils";
import { makeSubjectAutoDisposable } from "../utils/rx";
import {
	concatCommand,
	dispatchLocalCommand$,
	type ICommand,
	isCommandTerminalResponse,
	unwrapCommandTerminalResponse,
} from "../utils/rx/command";
import type { AmagiAuthClient, AmagiAuthClientEntry } from "./client";

export interface CreateAppCoreAuthEntryOptions {
	source: string;
	settings: ClientSettingsV1;
}

export interface AppCoreAuthEntryFactory {
	createEntry(options: CreateAppCoreAuthEntryOptions): AmagiAuthClientEntry;
}

interface AuthSettingsSelectors {
	settings: ClientSettingsV1;
	apiBaseUrl: string;
	enabledAuthSources: string[];
	selectedAuthSource: string | null;
}

interface HandleRegistryInputs {
	settings: ClientSettingsV1;
	apiBaseUrl: string;
	enabledAuthSources: string[];
}

interface HandleSynchronizationSignals {
	syncSettled: boolean;
	syncInFlight: boolean;
	lastSyncError: string | null;
}

type SynchronizeScope = "enabled" | "selected";
type SynchronizeCommand = ICommand<{ scope: SynchronizeScope }>;
type SessionCommand = ICommand<{
	kind: "login" | "logout";
	source: string;
}>;

function areHandleRegistryInputsEqual(
	left: HandleRegistryInputs,
	right: HandleRegistryInputs,
): boolean {
	return (
		left.apiBaseUrl === right.apiBaseUrl &&
		isEqual(left.enabledAuthSources, right.enabledAuthSources)
	);
}

function resolveHandleRegistryInputs(options: {
	selectors: AuthSettingsSelectors;
	endpointSnapshot: EndpointsSnapshot | null;
}): HandleRegistryInputs {
	const { endpointSnapshot, selectors } = options;
	if (
		endpointSnapshot === null ||
		endpointSnapshot.apiBaseUrl !== selectors.apiBaseUrl ||
		!isReachableEndpointsSnapshot(endpointSnapshot)
	) {
		return {
			settings: selectors.settings,
			apiBaseUrl: selectors.apiBaseUrl,
			enabledAuthSources: [],
		};
	}

	const availableAuthSources = new Set(
		endpointSnapshot.meta.oidcSources.map((entry) => entry.source),
	);

	return {
		settings: selectors.settings,
		apiBaseUrl: selectors.apiBaseUrl,
		enabledAuthSources: selectors.enabledAuthSources.filter((source) =>
			availableAuthSources.has(source),
		),
	};
}

function selectAuthSettings(settings: ClientSettingsV1): AuthSettingsSelectors {
	return {
		settings,
		apiBaseUrl: normalizeSettingsApiBaseUrl(settings.apiBaseUrl),
		enabledAuthSources: [...settings.enabledAuthSources],
		selectedAuthSource: settings.selectedAuthSource,
	};
}

function orderHandlesBySources(
	sources: readonly string[],
	handles: Record<string, AmagiAuthClient>,
): Record<string, AmagiAuthClient> {
	return Object.fromEntries(
		sources.flatMap((source) =>
			handles[source] ? [[source, handles[source]]] : [],
		),
	) as Record<string, AmagiAuthClient>;
}

function isEndpointSnapshotSettled(options: {
	selectors: AuthSettingsSelectors;
	endpointSnapshot: EndpointsSnapshot | null;
}): boolean {
	const { endpointSnapshot, selectors } = options;
	return (
		endpointSnapshot !== null &&
		endpointSnapshot.apiBaseUrl === selectors.apiBaseUrl &&
		endpointSnapshot.connectionStatus !== ConnectionStatus.Unknown &&
		endpointSnapshot.connectionStatus !== ConnectionStatus.Checking
	);
}

function observeHandleSynchronizationSignals(
	handles: Record<string, AmagiAuthClient>,
): Observable<Record<string, HandleSynchronizationSignals>> {
	const entries = Object.entries(handles);
	if (entries.length === 0) {
		return of({});
	}

	return combineLatest(
		entries.map(([source, client]) =>
			combineLatest([
				client.syncSettled$,
				client.syncInFlight$,
				client.lastSyncError$,
			]).pipe(
				map(([syncSettled, syncInFlight, lastSyncError]) => [
					source,
					{ syncSettled, syncInFlight, lastSyncError },
				]),
			),
		),
	).pipe(
		map(
			(signals) =>
				Object.fromEntries(signals) as Record<
					string,
					HandleSynchronizationSignals
				>,
		),
	);
}

interface AuthDependencies {
	destroyRef: AppCoreDestroyRef;
	settingsService: SettingsService;
	endpointsService: EndpointsService;
	entryFactory: AppCoreAuthEntryFactory;
}

export class AuthService extends ScopedService<AuthDependencies> {
	private readonly destroy$ = this.destroyRef.destroyed$;
	// Keep the init input for lifecycle symmetry with destroyRef/destroy$ so
	// future domain services can copy the same init/dispose shape even when
	// auth currently has no init-driven side effects.
	readonly init$ = makeSubjectAutoDisposable(
		new Subject<void>(),
		this.destroyRef,
	);

	private readonly registry =
		TokenSetClientRegistry.fromEnvironmentConfig<AmagiAuthClient>({
			environment: createFoundationEnvironment({}),
		});

	private readonly synchronizeRequestsSubject = makeSubjectAutoDisposable(
		new Subject<SynchronizeCommand>(),
		this.destroyRef,
	);
	private readonly synchronizeResponses$ = this.synchronizeRequestsSubject.pipe(
		concatCommand((command) =>
			this.runSynchronizeCommand(command.payload.scope),
		),
		takeUntil(this.destroy$),
		share(),
	);
	private readonly sessionCommandRequestsSubject = makeSubjectAutoDisposable(
		new Subject<SessionCommand>(),
		this.destroyRef,
	);
	private readonly sessionCommandResponses$ =
		this.sessionCommandRequestsSubject.pipe(
			concatCommand((command) => this.runSessionCommand(command.payload)),
			takeUntil(this.destroy$),
			share(),
		);
	private readonly selectors$ = this.deps.settingsService.settings$.pipe(
		map(selectAuthSettings),
		shareReplay({ bufferSize: 1, refCount: true }),
	);
	private readonly selectedSource$ = this.selectors$.pipe(
		map((selectors) =>
			isAppCoreClientSettingsConfigured(selectors.settings)
				? selectors.selectedAuthSource
				: null,
		),
		distinctUntilChanged(),
		shareReplay({ bufferSize: 1, refCount: true }),
	);
	private readonly readyClients$ = from(this.registry.entries).pipe(
		map(() => this.readReadyRegistryClients()),
		distinctUntilChanged((left, right) => isEqual(left, right)),
		shareReplay({ bufferSize: 1, refCount: true }),
	);
	private readonly endpointSnapshot$ =
		this.deps.endpointsService.lastAvailableSnapshot$;
	private readonly sourceSynchronizationSignals$ = this.readyClients$.pipe(
		switchMap((handles) => observeHandleSynchronizationSignals(handles)),
		distinctUntilChanged((left, right) => isEqual(left, right)),
		shareReplay({ bufferSize: 1, refCount: true }),
	);
	readonly enabledClients$ = combineLatest([
		this.selectors$,
		this.endpointSnapshot$,
		this.readyClients$,
	]).pipe(
		filter(([selectors, endpointSnapshot, handles]) => {
			if (!isAppCoreClientSettingsConfigured(selectors.settings)) {
				return true;
			}

			if (!isEndpointSnapshotSettled({ selectors, endpointSnapshot }))
				return false;
			const expectedSources = resolveHandleRegistryInputs({
				selectors,
				endpointSnapshot,
			}).enabledAuthSources;
			return expectedSources.every(
				(source) => handles[source]?.baseUrl === selectors.apiBaseUrl,
			);
		}),
		map(([selectors, endpointSnapshot, handles]) => {
			if (!isAppCoreClientSettingsConfigured(selectors.settings)) {
				return {};
			}

			const enabledAuthSources = resolveHandleRegistryInputs({
				selectors,
				endpointSnapshot,
			}).enabledAuthSources;
			return orderHandlesBySources(enabledAuthSources, handles);
		}),
		distinctUntilChanged((left, right) => isEqual(left, right)),
		shareReplay({ bufferSize: 1, refCount: true }),
	);
	readonly selectedClient$ = this.selectedSource$.pipe(
		switchMap((selectedSource) => {
			if (!selectedSource) {
				return of(null);
			}

			return this.enabledClients$.pipe(
				map((enabledClients) => enabledClients[selectedSource] ?? null),
				distinctUntilChanged(),
			);
		}),
		distinctUntilChanged(),
		shareReplay({ bufferSize: 1, refCount: true }),
	);
	readonly synchronizingSources$ = this.sourceSynchronizationSignals$.pipe(
		map(
			(signals: Record<string, HandleSynchronizationSignals>) =>
				Object.fromEntries(
					Object.entries(signals)
						.filter(([, state]) => state.syncInFlight)
						.map(([source]) => [source, true]),
				) as Record<string, true>,
		),
		distinctUntilChanged((left, right) => isEqual(left, right)),
	);
	readonly usableAuthorizationHeader$ = this.selectedClient$.pipe(
		switchMap((client) => (client ? client.authorizationHeader$ : of(null))),
		distinctUntilChanged(),
	);
	readonly isAuthenticated$ = this.selectedClient$.pipe(
		switchMap((client) => (client ? client.isAuthenticated$ : of(false))),
		distinctUntilChanged(),
	);
	private disposed = false;

	constructor(deps: AuthDependencies) {
		super(deps);
		combineLatest([this.selectors$, this.endpointSnapshot$])
			.pipe(
				map(([selectors, endpointSnapshot]) =>
					resolveHandleRegistryInputs({
						selectors,
						endpointSnapshot,
					}),
				),
				distinctUntilChanged(areHandleRegistryInputsEqual),
				concatMap((selectors) => this.reconcileRegistryEntries(selectors)),
				takeUntil(this.destroy$),
			)
			.subscribe();

		combineLatest([
			this.selectors$,
			this.readyClients$,
			this.sourceSynchronizationSignals$,
		])
			.pipe(takeUntil(this.destroy$))
			.subscribe(([selectors, handles, sourceSynchronizationSignals]) => {
				void this.autoSynchronizeSelectedSource(
					selectors,
					handles,
					sourceSynchronizationSignals,
				).catch(() => undefined);
			});

		this.destroyRef.onDestroy(() => {
			this.finalizeDispose();
		});
	}

	async ensureReady(): Promise<void> {
		if (this.isClosed()) {
			throw new Error("AuthService has been disposed");
		}

		await firstValueFrom(
			this.selectedClient$.pipe(
				takeUntil(this.destroy$),
				throwIfEmpty(() => new Error("AuthService has been disposed")),
			),
		);
		await this.dispatchSynchronizeCommand("enabled");
	}

	startSessionSynchronization(): void {
		if (this.isClosed()) {
			return;
		}

		void this.dispatchSynchronizeCommand("enabled").catch(() => undefined);
	}

	async waitForSelectedSessionSynchronization(): Promise<void> {
		if (this.isClosed()) {
			throw new Error("AuthService has been disposed");
		}

		await this.dispatchSynchronizeCommand("selected");
	}

	async login(source: string): Promise<void> {
		if (this.isClosed()) {
			throw new Error("AuthService has been disposed");
		}

		await this.dispatchSessionCommand("login", source);
	}

	async logout(source: string): Promise<void> {
		if (this.isClosed()) {
			throw new Error("AuthService has been disposed");
		}

		await this.dispatchSessionCommand("logout", source);
	}

	async whenUsableAuthorizationHeaderReady(options: {
		apiBaseUrl: string;
	}): Promise<string | null> {
		const selected = await firstValueFrom(
			this.selectedClient$.pipe(takeUntil(this.destroy$)),
		);
		if (
			!selected ||
			selected.baseUrl !== normalizeSettingsApiBaseUrl(options.apiBaseUrl)
		)
			return null;
		const header = await selected.ensureBoundAuthorizationHeader();
		const current = await firstValueFrom(
			this.selectedClient$.pipe(takeUntil(this.destroy$)),
		);
		return selected === current ? header : null;
	}

	async whenAuthenticatedReady(): Promise<boolean> {
		return firstValueFrom(
			this.isAuthenticated$.pipe(
				takeUntil(this.destroy$),
				throwIfEmpty(() => new Error("AuthService has been disposed")),
			),
		);
	}

	private isClosed(): boolean {
		return this.disposed || this.destroyRef.isDestroyed();
	}

	private async whenSelectorsReady(): Promise<AuthSettingsSelectors> {
		return firstValueFrom(
			this.selectors$.pipe(
				takeUntil(this.destroy$),
				throwIfEmpty(() => new Error("AuthService has been disposed")),
			),
		);
	}

	private dispatchSynchronizeCommand(scope: SynchronizeScope): Promise<void> {
		return firstValueFrom(
			dispatchLocalCommand$({
				requests$: this.synchronizeRequestsSubject,
				responses$: this.synchronizeResponses$,
				payload: { scope },
			}).pipe(
				takeUntil(this.destroy$),
				filter(isCommandTerminalResponse),
				throwIfEmpty(() => new Error("AuthService has been disposed")),
				map((response) => unwrapCommandTerminalResponse(response)),
			),
		);
	}

	private dispatchSessionCommand(
		kind: "login" | "logout",
		source: string,
	): Promise<void> {
		return firstValueFrom(
			dispatchLocalCommand$({
				requests$: this.sessionCommandRequestsSubject,
				responses$: this.sessionCommandResponses$,
				payload: { kind, source },
			}).pipe(
				takeUntil(this.destroy$),
				filter(isCommandTerminalResponse),
				throwIfEmpty(() => new Error("AuthService has been disposed")),
				map((response) => unwrapCommandTerminalResponse(response)),
			),
		);
	}

	private _getHandles(): Record<string, AmagiAuthClient> {
		return this.readReadyRegistryClients();
	}

	private async runSynchronizeCommand(scope: SynchronizeScope): Promise<void> {
		const selectors = await this.whenSelectorsReady();
		if (!isAppCoreClientSettingsConfigured(selectors.settings)) {
			return;
		}

		if (scope === "selected") {
			const selectedAuthSource = selectors.selectedAuthSource;
			if (
				!selectedAuthSource ||
				!selectors.enabledAuthSources.includes(selectedAuthSource)
			) {
				return;
			}

			const selectedClient = this._getHandles()[selectedAuthSource];
			if (!selectedClient) {
				return;
			}

			if (await firstValueFrom(selectedClient.syncSettled$.pipe(take(1)))) {
				return;
			}

			await this.synchronizeSource(selectedAuthSource);
			return;
		}

		await Promise.all(
			selectors.enabledAuthSources.map((source) =>
				this.synchronizeSource(source),
			),
		);
	}

	private async autoSynchronizeSelectedSource(
		selectors: AuthSettingsSelectors,
		handles: Record<string, AmagiAuthClient>,
		sourceSynchronizationSignals: Record<string, HandleSynchronizationSignals>,
	): Promise<void> {
		if (!isAppCoreClientSettingsConfigured(selectors.settings)) {
			return;
		}

		const selectedAuthSource = selectors.selectedAuthSource;
		if (
			!selectedAuthSource ||
			!selectors.enabledAuthSources.includes(selectedAuthSource)
		) {
			return;
		}

		const client = handles[selectedAuthSource];
		if (!client || client.baseUrl !== selectors.apiBaseUrl) {
			return;
		}

		const selectedSynchronizationSignals =
			sourceSynchronizationSignals[selectedAuthSource];
		if (!selectedSynchronizationSignals) {
			return;
		}

		if (
			selectedSynchronizationSignals.syncSettled ||
			selectedSynchronizationSignals.syncInFlight
		) {
			return;
		}

		await this.synchronizeSource(selectedAuthSource);
	}

	private async runSessionCommand(command: {
		kind: "login" | "logout";
		source: string;
	}): Promise<void> {
		if (command.kind === "login") {
			await this.loginNow(command.source);
			return;
		}

		await this.logoutNow(command.source);
	}

	private async synchronizeSource(source: string): Promise<void> {
		return this.runSourceSynchronization(source);
	}

	private async runSourceSynchronization(source: string): Promise<void> {
		const client = this._getHandles()[source];
		if (!client) {
			return;
		}

		try {
			await client.ensureReady();
			if (this._getHandles()[source] !== client) {
				return;
			}
		} catch (error) {
			if (this._getHandles()[source] !== client) {
				return;
			}
			throw error;
		}
	}

	private async loginNow(source: string): Promise<void> {
		const selectors = await this.whenSelectorsReady();
		if (
			this.isClosed() ||
			!isAppCoreClientSettingsConfigured(selectors.settings) ||
			!selectors.enabledAuthSources.includes(source)
		) {
			if (this.isClosed()) {
				throw new Error("AuthService has been disposed");
			}
			return;
		}

		const client = this._getHandles()[source];
		if (!client) {
			return;
		}
		if (selectors.selectedAuthSource !== source)
			await this.deps.settingsService.selectAuthSource(source);
		await client.login();
	}

	private async logoutNow(source: string): Promise<void> {
		if (this.isClosed()) {
			throw new Error("AuthService has been disposed");
		}

		const client = this._getHandles()[source];
		if (!client) {
			return;
		}

		await client.logout();
		if (this.isClosed() || this._getHandles()[source] !== client) {
			if (this.isClosed()) {
				throw new Error("AuthService has been disposed");
			}
			return;
		}
	}

	private readReadyRegistryClients(): Record<string, AmagiAuthClient> {
		return Object.fromEntries(
			this.registry.entries
				.get()
				.flatMap((record) =>
					record.status === ResourceStatus.Resolved
						? [[record.meta.clientKey, record.client] as const]
						: [],
				),
		);
	}

	private async registerEntry(
		options: CreateAppCoreAuthEntryOptions,
	): Promise<void> {
		const entry = this.deps.entryFactory.createEntry(options);
		this.registry.register(entry);
		try {
			await this.registry.clientResourceFor(options.source).whenValue();
		} catch (error) {
			this.registry.unregister(options.source);
			throw error;
		}
	}

	private async reconcileRegistryEntries(
		selectors: HandleRegistryInputs,
	): Promise<void> {
		const currentHandles = this.readReadyRegistryClients();

		if (!isAppCoreClientSettingsConfigured(selectors.settings)) {
			if (Object.keys(currentHandles).length === 0) {
				return;
			}

			await Promise.allSettled(
				Object.values(currentHandles).map((handle) => this.clearHandle(handle)),
			);
			return;
		}

		const baseUrlChanged = Object.values(currentHandles).some(
			(client) => client.baseUrl !== selectors.apiBaseUrl,
		);

		if (baseUrlChanged) {
			await Promise.allSettled(
				Object.values(currentHandles).map((client) => this.clearHandle(client)),
			);
		}

		if (!baseUrlChanged) {
			await Promise.allSettled(
				Object.entries(currentHandles)
					.filter(([source]) => !selectors.enabledAuthSources.includes(source))
					.map(([, client]) => this.clearHandle(client)),
			);
		}

		const nextHandles: Record<string, AmagiAuthClient> = {};

		if (!baseUrlChanged) {
			for (const source of selectors.enabledAuthSources) {
				const existingHandle = currentHandles[source];
				if (!existingHandle) {
					continue;
				}

				nextHandles[source] = existingHandle;
			}
		}

		await Promise.all(
			selectors.enabledAuthSources
				.filter((source) => !nextHandles[source])
				.map((source) =>
					this.registerEntry({
						source,
						settings: selectors.settings,
					}),
				),
		);
	}

	private async clearHandle(handle: AmagiAuthClient): Promise<void> {
		try {
			await handle.logout();
		} finally {
			if (this.readReadyRegistryClients()[handle.source] === handle) {
				this.registry.unregister(handle.source);
			} else {
				handle.dispose();
			}
		}
	}

	private finalizeDispose(): void {
		if (this.disposed) {
			return;
		}

		this.disposed = true;
		this.registry.dispose();
	}
}
