import {
	createFoundationEnvironment,
	ResourceStatus,
} from "@securitydept/client";
import {
	type Command,
	CommandResponseType,
	concatCommand,
	dispatchCommandLocallyToStream,
	unwrapCommandTerminalResponse,
} from "@securitydept/client/rx";
import { TokenSetClientRegistry } from "@securitydept/token-set-context-client/registry";
import { isEqual } from "es-toolkit/predicate";
import {
	combineLatest,
	concatMap,
	distinctUntilChanged,
	EMPTY,
	filter,
	firstValueFrom,
	from,
	map,
	merge,
	type Observable,
	of,
	pairwise,
	Subject,
	share,
	shareReplay,
	switchMap,
	takeUntil,
	throwIfEmpty,
} from "rxjs";
import { type AppCoreDestroyRef, ScopedService } from "../app/destroy-ref";
import { makeSubjectAutoDisposable } from "../rxjs/lifetime";
import type { ServerConnectionService } from "../server-connection/service";
import {
	isConnectionConfigured,
	normalizeApiBaseUrl,
} from "../server-connection/settings";
import {
	type ConnectionSnapshot,
	ConnectionStatus,
	isReachableConnectionSnapshot,
} from "../server-connection/snapshot";
import type { ClientSettings } from "../settings/client-settings";
import type { SettingsService } from "../settings/service";
import type { AmagiAuthClient } from "./client";
import type { LoginSessionStorage } from "./login-session-storage";
import type { AmagiAuthClientEntry } from "./registry";
import {
	type AuthSessionState,
	authenticated,
	observeAuthSession,
} from "./session";

export interface CreateAppCoreAuthEntryOptions {
	source: string;
	settings: ClientSettings;
}

export interface AppCoreAuthEntryFactory {
	createEntry(options: CreateAppCoreAuthEntryOptions): AmagiAuthClientEntry;
}

export interface AuthenticatedIdentity {
	apiBaseUrl: string;
	oidcSource: string;
	subject: string;
}

interface AuthSettingsSelectors {
	settings: ClientSettings;
	apiBaseUrl: string;
	enabledAuthSources: string[];
	selectedAuthSource: string | null;
}

interface AuthRegistryInputs {
	settings: ClientSettings;
	apiBaseUrl: string;
	enabledAuthSources: string[];
}

type SynchronizeScope = "enabled" | "selected";
type SynchronizeCommand = Command<{ scope: SynchronizeScope }>;
type SessionCommand = Command<{
	kind: "login" | "logout";
	source: string;
}>;

function areAuthRegistryInputsEqual(
	left: AuthRegistryInputs,
	right: AuthRegistryInputs,
): boolean {
	return (
		left.apiBaseUrl === right.apiBaseUrl &&
		isEqual(left.enabledAuthSources, right.enabledAuthSources)
	);
}

function resolveAuthRegistryInputs(options: {
	selectors: AuthSettingsSelectors;
	connectionSnapshot: ConnectionSnapshot | null;
}): AuthRegistryInputs {
	const { connectionSnapshot, selectors } = options;
	if (
		connectionSnapshot === null ||
		connectionSnapshot.apiBaseUrl !== selectors.apiBaseUrl ||
		!isReachableConnectionSnapshot(connectionSnapshot)
	) {
		return {
			settings: selectors.settings,
			apiBaseUrl: selectors.apiBaseUrl,
			enabledAuthSources: [],
		};
	}

	const availableAuthSources = new Set(
		connectionSnapshot.meta.oidcSources.map((entry) => entry.source),
	);

	return {
		settings: selectors.settings,
		apiBaseUrl: selectors.apiBaseUrl,
		enabledAuthSources: selectors.enabledAuthSources.filter((source) =>
			availableAuthSources.has(source),
		),
	};
}

function selectAuthSettings(settings: ClientSettings): AuthSettingsSelectors {
	return {
		settings,
		apiBaseUrl: normalizeApiBaseUrl(settings.apiBaseUrl),
		enabledAuthSources: [...settings.enabledAuthSources],
		selectedAuthSource: settings.selectedAuthSource,
	};
}

function orderClientsBySource(
	sources: readonly string[],
	clients: Record<string, AmagiAuthClient>,
): Record<string, AmagiAuthClient> {
	return Object.fromEntries(
		sources.flatMap((source) =>
			clients[source] ? [[source, clients[source]]] : [],
		),
	) as Record<string, AmagiAuthClient>;
}

function isConnectionSnapshotSettled(options: {
	selectors: AuthSettingsSelectors;
	connectionSnapshot: ConnectionSnapshot | null;
}): boolean {
	const { connectionSnapshot, selectors } = options;
	return (
		connectionSnapshot !== null &&
		connectionSnapshot.apiBaseUrl === selectors.apiBaseUrl &&
		connectionSnapshot.connectionStatus !== ConnectionStatus.Unknown &&
		connectionSnapshot.connectionStatus !== ConnectionStatus.Checking
	);
}

function observeSourceSessions(
	clients: Record<string, AmagiAuthClient>,
): Observable<Record<string, AuthSessionState>> {
	const sources = Object.entries(clients);
	if (!sources.length) return of({});
	return combineLatest(
		sources.map(([source, client]) =>
			observeAuthSession(client).pipe(
				map((session) => [source, session] as const),
			),
		),
	).pipe(map((entries) => Object.fromEntries(entries)));
}

interface AuthDependencies {
	loginStorage: LoginSessionStorage | null;
	fetchImpl: typeof fetch;
	destroyRef: AppCoreDestroyRef;
	settingsService: SettingsService;
	serverConnectionService: ServerConnectionService;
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
			environment: createFoundationEnvironment({
				transportForStdFetchCreateOptions: { fetch: this.deps.fetchImpl },
			}),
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
			isConnectionConfigured(selectors.settings)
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
	private readonly connectionSnapshot$ =
		this.deps.serverConnectionService.lastAvailableSnapshot$;
	readonly sessions$ = this.readyClients$.pipe(
		switchMap((clients) => observeSourceSessions(clients)),
		distinctUntilChanged((left, right) => isEqual(left, right)),
		shareReplay({ bufferSize: 1, refCount: true }),
	);
	readonly enabledClients$ = combineLatest([
		this.selectors$,
		this.connectionSnapshot$,
		this.readyClients$,
	]).pipe(
		filter(([selectors, connectionSnapshot, clients]) => {
			if (!isConnectionConfigured(selectors.settings)) {
				return true;
			}

			if (!isConnectionSnapshotSettled({ selectors, connectionSnapshot }))
				return false;
			const expectedSources = resolveAuthRegistryInputs({
				selectors,
				connectionSnapshot,
			}).enabledAuthSources;
			return expectedSources.every(
				(source) => clients[source]?.baseUrl === selectors.apiBaseUrl,
			);
		}),
		map(([selectors, connectionSnapshot, clients]) => {
			if (!isConnectionConfigured(selectors.settings)) {
				return {};
			}

			const enabledAuthSources = resolveAuthRegistryInputs({
				selectors,
				connectionSnapshot,
			}).enabledAuthSources;
			return orderClientsBySource(enabledAuthSources, clients);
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
	readonly synchronizingSources$ = this.sessions$.pipe(
		map(
			(signals: Record<string, AuthSessionState>) =>
				Object.fromEntries(
					Object.entries(signals)
						.filter(([, state]) => state.checking)
						.map(([source]) => [source, true]),
				) as Record<string, true>,
		),
		distinctUntilChanged((left, right) => isEqual(left, right)),
		shareReplay({ bufferSize: 1, refCount: true }),
	);
	readonly usableAuthorizationHeader$ = this.selectedClient$.pipe(
		switchMap((client) =>
			client
				? from(client.authorizationHeaderValue).pipe(
						filter(
							(snapshot) =>
								snapshot.status !== ResourceStatus.Idle &&
								snapshot.status !== ResourceStatus.Loading,
						),
						map((snapshot) =>
							snapshot.status === ResourceStatus.Resolved ||
							snapshot.status === ResourceStatus.Reloading
								? (snapshot.value ?? null)
								: null,
						),
					)
				: of(null),
		),
		distinctUntilChanged(),
		shareReplay({ bufferSize: 1, refCount: true }),
	);
	private readonly authenticatedClient$ = this.selectedClient$.pipe(
		switchMap((client) =>
			client
				? from(client.isAuthenticated).pipe(
						filter(
							(snapshot) =>
								snapshot.status !== ResourceStatus.Idle &&
								snapshot.status !== ResourceStatus.Loading,
						),
						map((snapshot) => (authenticated(snapshot) ? client : null)),
					)
				: of(null),
		),
		distinctUntilChanged(),
		shareReplay({ bufferSize: 1, refCount: true }),
	);
	readonly isAuthenticated$ = this.authenticatedClient$.pipe(
		map((client) => client !== null),
		distinctUntilChanged(),
	);
	/** SDK identity scoped to the server that configured the OIDC source. */
	readonly authenticatedIdentity$ = this.authenticatedClient$.pipe(
		switchMap((client) =>
			client
				? observeAuthSession(client).pipe(
						filter((session) => session.settled),
						map((session): AuthenticatedIdentity | null =>
							session.isAuthenticated && session.subject
								? {
										apiBaseUrl: client.baseUrl,
										oidcSource: client.source,
										subject: session.subject,
									}
								: null,
						),
					)
				: of(null),
		),
		distinctUntilChanged((left, right) => isEqual(left, right)),
		shareReplay({ bufferSize: 1, refCount: true }),
	);
	/**
	 * Whatever was kept for the signed-in user has to go: the session was found
	 * signed out or was left, or a sign-in starts, which may be for someone else.
	 * Renewing tokens is none of these.
	 */
	readonly loginInvalidated$: Observable<void> = merge(
		this.authenticatedIdentity$.pipe(
			pairwise(),
			filter(([previous]) => previous !== null),
		),
		this.selectedClient$.pipe(
			switchMap((client) =>
				client
					? merge(
							client.loginInFlight$.pipe(filter(Boolean)),
							from(client.isAuthenticated).pipe(
								filter(
									(snapshot) =>
										snapshot.status === ResourceStatus.Resolved &&
										!snapshot.value,
								),
							),
						)
					: EMPTY,
			),
		),
	).pipe(
		map(() => undefined),
		takeUntil(this.destroy$),
		share(),
	);

	async openLoginStorage({ namespace }: { namespace: string }) {
		const storage = this.deps.loginStorage;
		if (!storage) return null;
		const identity = await firstValueFrom(
			this.authenticatedIdentity$.pipe(takeUntil(this.destroy$)),
			{ defaultValue: null },
		);
		return identity ? storage.open({ identity, namespace }) : null;
	}
	readonly sessionExpired$ = this.selectedClient$.pipe(
		switchMap((client) => (client ? client.sessionExpired$ : EMPTY)),
		takeUntil(this.destroy$),
		share(),
	);
	private disposed = false;

	constructor(deps: AuthDependencies) {
		super(deps);
		const storage = deps.loginStorage;
		if (storage) this.loginInvalidated$.subscribe(() => storage.invalidate());
		combineLatest([this.selectors$, this.connectionSnapshot$])
			.pipe(
				map(([selectors, connectionSnapshot]) =>
					resolveAuthRegistryInputs({
						selectors,
						connectionSnapshot,
					}),
				),
				distinctUntilChanged(areAuthRegistryInputsEqual),
				concatMap((selectors) => this.reconcileRegistryEntries(selectors)),
				takeUntil(this.destroy$),
			)
			.subscribe();

		combineLatest([this.selectors$, this.readyClients$, this.sessions$])
			.pipe(takeUntil(this.destroy$))
			.subscribe(([selectors, clients, sourceSessions]) => {
				void this.autoSynchronizeSelectedSource(
					selectors,
					clients,
					sourceSessions,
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

		const selectors = await this.whenSelectorsReady();
		await firstValueFrom(
			combineLatest([
				this.selectors$,
				this.connectionSnapshot$,
				this.readyClients$,
			]).pipe(
				filter(([currentSelectors, connectionSnapshot, clients]) => {
					if (currentSelectors.apiBaseUrl !== selectors.apiBaseUrl) {
						return false;
					}
					if (!isConnectionConfigured(currentSelectors.settings)) {
						return Object.keys(clients).length === 0;
					}
					if (
						!isConnectionSnapshotSettled({
							selectors: currentSelectors,
							connectionSnapshot,
						})
					) {
						return false;
					}
					const expectedSources = resolveAuthRegistryInputs({
						selectors: currentSelectors,
						connectionSnapshot,
					}).enabledAuthSources;
					return (
						Object.keys(clients).length === expectedSources.length &&
						expectedSources.every(
							(source) =>
								clients[source]?.baseUrl === currentSelectors.apiBaseUrl,
						)
					);
				}),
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

	async publishSpokeAlias(spokeAlias: string): Promise<void> {
		const client = await firstValueFrom(
			this.authenticatedClient$.pipe(
				takeUntil(this.destroy$),
				throwIfEmpty(() => new Error("AuthService has been disposed")),
			),
		);
		await client?.loadBoundUserInfo({ spokeAlias });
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
			selected.baseUrl !== normalizeApiBaseUrl(options.apiBaseUrl)
		)
			return null;
		const header = await selected.ensureBoundAuthorizationHeader();
		const current = await firstValueFrom(
			this.selectedClient$.pipe(takeUntil(this.destroy$)),
		);
		return selected === current ? header : null;
	}

	async handleUnauthorizedResponse(options: {
		apiBaseUrl: string;
	}): Promise<void> {
		if (this.isClosed()) {
			return;
		}
		const selected = await firstValueFrom(
			this.selectedClient$.pipe(takeUntil(this.destroy$)),
		).catch(() => null);
		if (
			!selected ||
			selected.baseUrl !== normalizeApiBaseUrl(options.apiBaseUrl)
		) {
			return;
		}
		await selected.invalidateSession();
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
			dispatchCommandLocallyToStream({
				requestStream: this.synchronizeRequestsSubject,
				responseStream: this.synchronizeResponses$,
				payload: { scope },
			}).pipe(
				takeUntil(this.destroy$),
				filter((response) => response.type !== CommandResponseType.Data),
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
			dispatchCommandLocallyToStream({
				requestStream: this.sessionCommandRequestsSubject,
				responseStream: this.sessionCommandResponses$,
				payload: { kind, source },
			}).pipe(
				takeUntil(this.destroy$),
				filter((response) => response.type !== CommandResponseType.Data),
				throwIfEmpty(() => new Error("AuthService has been disposed")),
				map((response) => unwrapCommandTerminalResponse(response)),
			),
		);
	}

	private async runSynchronizeCommand(scope: SynchronizeScope): Promise<void> {
		const selectors = await this.whenSelectorsReady();
		if (!isConnectionConfigured(selectors.settings)) {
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

			const selectedClient =
				this.readReadyRegistryClients()[selectedAuthSource];
			if (!selectedClient) {
				return;
			}

			const status = selectedClient.authSnapshot.get().status;
			if (status !== ResourceStatus.Idle && status !== ResourceStatus.Loading) {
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
		clients: Record<string, AmagiAuthClient>,
		sourceSessions: Record<string, AuthSessionState>,
	): Promise<void> {
		if (!isConnectionConfigured(selectors.settings)) {
			return;
		}

		const selectedAuthSource = selectors.selectedAuthSource;
		if (
			!selectedAuthSource ||
			!selectors.enabledAuthSources.includes(selectedAuthSource)
		) {
			return;
		}

		const client = clients[selectedAuthSource];
		if (!client || client.baseUrl !== selectors.apiBaseUrl) {
			return;
		}

		const selectedSession = sourceSessions[selectedAuthSource];
		if (!selectedSession) {
			return;
		}

		if (selectedSession.settled || selectedSession.checking) {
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
		const client = this.readReadyRegistryClients()[source];
		if (!client) {
			return;
		}

		try {
			await client.start();
			if (this.readReadyRegistryClients()[source] !== client) {
				return;
			}
		} catch (error) {
			if (this.readReadyRegistryClients()[source] !== client) {
				return;
			}
			throw error;
		}
	}

	private async loginNow(source: string): Promise<void> {
		const selectors = await this.whenSelectorsReady();
		if (
			this.isClosed() ||
			!isConnectionConfigured(selectors.settings) ||
			!selectors.enabledAuthSources.includes(source)
		) {
			if (this.isClosed()) {
				throw new Error("AuthService has been disposed");
			}
			return;
		}

		const client = this.readReadyRegistryClients()[source];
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

		const client = this.readReadyRegistryClients()[source];
		if (!client) {
			return;
		}

		await client.logout();
		if (this.isClosed() || this.readReadyRegistryClients()[source] !== client) {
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
		selectors: AuthRegistryInputs,
	): Promise<void> {
		const currentClients = this.readReadyRegistryClients();

		if (!isConnectionConfigured(selectors.settings)) {
			if (Object.keys(currentClients).length === 0) {
				return;
			}

			await Promise.allSettled(
				Object.values(currentClients).map((client) =>
					this.signOutAndUnregister(client),
				),
			);
			return;
		}

		const baseUrlChanged = Object.values(currentClients).some(
			(client) => client.baseUrl !== selectors.apiBaseUrl,
		);

		if (baseUrlChanged) {
			await Promise.allSettled(
				Object.values(currentClients).map((client) =>
					this.signOutAndUnregister(client),
				),
			);
		}

		if (!baseUrlChanged) {
			await Promise.allSettled(
				Object.entries(currentClients)
					.filter(([source]) => !selectors.enabledAuthSources.includes(source))
					.map(([, client]) => this.signOutAndUnregister(client)),
			);
		}

		await Promise.all(
			selectors.enabledAuthSources
				.filter((source) => baseUrlChanged || !currentClients[source])
				.map((source) =>
					this.registerEntry({
						source,
						settings: selectors.settings,
					}),
				),
		);
	}

	private async signOutAndUnregister(client: AmagiAuthClient): Promise<void> {
		try {
			await client.logout();
		} finally {
			if (this.readReadyRegistryClients()[client.source] === client) {
				this.registry.unregister(client.source);
			} else {
				client[Symbol.dispose]();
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
