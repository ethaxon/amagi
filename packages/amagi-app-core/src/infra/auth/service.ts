import {
	type FactoryProvider,
	InjectionToken,
	Injector,
	inject,
	type Provider,
	runInInjectionContext,
} from "injection-js";
import { atomWithObservable } from "jotai/utils";
import { createStore } from "jotai/vanilla";
import {
	combineLatest,
	concatMap,
	distinctUntilChanged,
	filter,
	firstValueFrom,
	map,
	type Observable,
	of,
	Subject,
	share,
	switchMap,
	takeUntil,
	throwIfEmpty,
} from "rxjs";
import { APP_CORE_DESTROY_REF } from "../app/destroy-ref";
import { provideAppInitializer } from "../app/initializer";
import { ConnectionStatus } from "../endpoints/core";
import {
	APP_CORE_ENDPOINTS_SERVICE,
	type EndpointsService,
	type EndpointsSnapshot,
} from "../endpoints/service";
import type { ClientSettingsV1 } from "../settings/core";
import {
	APP_CORE_SETTINGS_SERVICE,
	type SettingsService,
} from "../settings/service";
import { isAppCoreClientSettingsConfigured } from "../settings/utils";
import { makeSubjectAutoDisposable, PeekableReplaySubject } from "../utils/rx";
import {
	concatCommand,
	dispatchLocalCommand$,
	type ICommand,
	isCommandTerminalResponse,
	unwrapCommandTerminalResponse,
} from "../utils/rx/command";
import type { AmagiAuthClient } from "./client";
import { AuthSourceSessionStatus, type AuthSourceSessionView } from "./session";
import {
	AuthSourceRuntimePhase,
	type AuthSourceRuntimeState,
} from "./utils";
import { isEqual } from "es-toolkit";

export interface CreateAppCoreAuthClientOptions {
	source: string;
	settings: ClientSettingsV1;
	endpointSnapshot$: Observable<EndpointsSnapshot | null>;
}

export interface AppCoreAuthClientFactory {
	createClient(options: CreateAppCoreAuthClientOptions): AmagiAuthClient;
}

export const APP_CORE_AUTH_CLIENT_FACTORY =
	new InjectionToken<AppCoreAuthClientFactory>("APP_CORE_AUTH_CLIENT_FACTORY");

export const APP_CORE_AUTH_SERVICE = new InjectionToken<AuthService>(
	"APP_CORE_AUTH_SERVICE",
);

export type ProvideAuthOptions = Record<string, never>;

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

interface SelectedAuthSessionProjection {
	settingsConfigured: boolean;
	enabledAuthSources: readonly string[];
	selectedAuthSource: string | null;
	endpointSettled: boolean;
	selectedSourceAdvertisedByEndpoint: boolean;
	selectedHandleAvailable: boolean;
	session: AuthSourceSessionView | null;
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
		endpointSnapshot.meta === null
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

function areHandleRegistriesEqual(
	left: Record<string, AmagiAuthClient>,
	right: Record<string, AmagiAuthClient>,
): boolean {
	const leftSources = Object.keys(left);
	const rightSources = Object.keys(right);
	if (leftSources.length !== rightSources.length) {
		return false;
	}
	return leftSources.every((source) => right[source] === left[source]);
}

function selectAuthSettings(settings: ClientSettingsV1): AuthSettingsSelectors {
	return {
		settings,
		apiBaseUrl: settings.apiBaseUrl.trim(),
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

function isSelectedAuthSessionInitialized(
	projection: SelectedAuthSessionProjection,
): boolean {
	if (!projection.settingsConfigured) {
		return true;
	}

	if (!projection.selectedAuthSource) {
		return true;
	}

	if (!projection.enabledAuthSources.includes(projection.selectedAuthSource)) {
		return true;
	}

	if (!projection.endpointSettled) {
		return false;
	}

	if (
		projection.selectedSourceAdvertisedByEndpoint &&
		!projection.selectedHandleAvailable
	) {
		return false;
	}

	if (!projection.selectedHandleAvailable) {
		return true;
	}

	if (!projection.session) {
		return false;
	}

	return projection.session.status !== AuthSourceSessionStatus.Unknown;
}

function observeHandleRegistryState(
	handles: Record<string, AmagiAuthClient>,
): Observable<Record<string, AuthSourceRuntimeState>> {
	const entries = Object.entries(handles);
	if (entries.length === 0) {
		return of({});
	}

	return combineLatest(
		entries.map(([source, client]) =>
			client.runtimeState$.pipe(map((runtimeState) => [source, runtimeState])),
		),
	).pipe(
		map(
			(states) =>
				Object.fromEntries(states) as Record<string, AuthSourceRuntimeState>,
		),
	);
}

function observeClientSessions(
	handles: Record<string, AmagiAuthClient>,
): Observable<Record<string, AuthSourceSessionView>> {
	const entries = Object.entries(handles);
	if (entries.length === 0) {
		return of({});
	}

	return combineLatest(
		entries.map(([source, client]) =>
			client.session$.pipe(map((session) => [source, session])),
		),
	).pipe(
		map(
			(sessions) =>
				Object.fromEntries(sessions) as Record<string, AuthSourceSessionView>,
		),
	);
}

export class AuthService {
	private readonly destroyRef = inject(APP_CORE_DESTROY_REF);
	private readonly destroy$ = this.destroyRef.destroyed$;
	// Keep the init input for lifecycle symmetry with destroyRef/destroy$ so
	// future domain services can copy the same init/dispose shape even when
	// auth currently has no init-driven side effects.
	readonly init$ = makeSubjectAutoDisposable(
		new Subject<void>(),
		this.destroyRef,
	);
	private readonly clientFactory = inject(APP_CORE_AUTH_CLIENT_FACTORY);
	private readonly endpointsService = inject<EndpointsService>(
		APP_CORE_ENDPOINTS_SERVICE,
	);
	private readonly settingsService = inject<SettingsService>(
		APP_CORE_SETTINGS_SERVICE,
	);
	private readonly selectorsSubject = makeSubjectAutoDisposable(
		new PeekableReplaySubject<AuthSettingsSelectors>(1),
		this.destroyRef,
	);
	private readonly handlesSubject = makeSubjectAutoDisposable(
		new PeekableReplaySubject<Record<string, AmagiAuthClient>>(1),
		this.destroyRef,
	);
	private readonly sourceStatesSubject = makeSubjectAutoDisposable(
		new PeekableReplaySubject<Record<string, AuthSourceRuntimeState>>(1),
		this.destroyRef,
	);
	private readonly sessionsSubject = makeSubjectAutoDisposable(
		new PeekableReplaySubject<Record<string, AuthSourceSessionView>>(1),
		this.destroyRef,
	);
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
	readonly store = createStore();
	private readonly selectors$ = this.selectorsSubject.asObservable();
	private readonly handles$ = this.handlesSubject.asObservable();
	private readonly sourceStates$ = this.sourceStatesSubject
		.asObservable()
		.pipe(distinctUntilChanged((left, right) => isEqual(left, right)));
	private readonly endpointSnapshot$ =
		this.endpointsService.lastAvailableSnapshot$;
	readonly sessions$ = this.sessionsSubject
		.asObservable()
		.pipe(distinctUntilChanged((left, right) => isEqual(left, right)));
	readonly synchronizingSources$ = this.sourceStates$.pipe(
		map(
			(states: Record<string, AuthSourceRuntimeState>) =>
				Object.fromEntries(
					Object.entries(states)
						.filter(
							([, state]) =>
								state.phase === AuthSourceRuntimePhase.Synchronizing,
						)
						.map(([source]) => [source, true]),
				) as Record<string, true>,
		),
		distinctUntilChanged((left, right) => isEqual(left, right)),
	);
	private readonly selectedSessionProjection$ = combineLatest([
		this.sessions$,
		this.selectors$,
		this.handles$,
		this.endpointSnapshot$,
	]).pipe(
		map(
			([
				sessions,
				selectors,
				handles,
				endpointSnapshot,
			]): SelectedAuthSessionProjection => ({
				settingsConfigured: isAppCoreClientSettingsConfigured(
					selectors.settings,
				),
				enabledAuthSources: selectors.enabledAuthSources,
				selectedAuthSource: selectors.selectedAuthSource,
				endpointSettled:
					endpointSnapshot !== null &&
					endpointSnapshot.apiBaseUrl === selectors.apiBaseUrl &&
					endpointSnapshot.connectionStatus !== ConnectionStatus.Unknown &&
					endpointSnapshot.connectionStatus !== ConnectionStatus.Checking,
				selectedSourceAdvertisedByEndpoint:
					selectors.selectedAuthSource !== null &&
					endpointSnapshot?.apiBaseUrl === selectors.apiBaseUrl &&
					endpointSnapshot.meta?.oidcSources.some(
						(entry: { source: string }) =>
							entry.source === selectors.selectedAuthSource,
					) === true,
				selectedHandleAvailable: selectors.selectedAuthSource
					? handles[selectors.selectedAuthSource] !== undefined
					: false,
				session: selectors.selectedAuthSource
					? (sessions[selectors.selectedAuthSource] ?? null)
					: null,
			}),
		),
	);
	readonly selectedSession$ = this.selectedSessionProjection$.pipe(
		filter(isSelectedAuthSessionInitialized),
		map((projection) => projection.session),
		distinctUntilChanged((left, right) => isEqual(left, right)),
	);
	readonly selectedSessionReady$ = this.selectedSessionProjection$.pipe(
		map(isSelectedAuthSessionInitialized),
		distinctUntilChanged(),
	);
	readonly usableAuthorizationHeader$ = this.selectedSession$.pipe(
		map((session) => session?.authorizationHeader ?? null),
		distinctUntilChanged(),
	);
	readonly isAuthenticated$ = this.selectedSession$.pipe(
		map((session) => session?.status === AuthSourceSessionStatus.Authenticated),
		distinctUntilChanged(),
	);
	readonly sessionsAtom = atomWithObservable(() => this.sessions$);
	readonly synchronizingSourcesAtom = atomWithObservable(
		() => this.synchronizingSources$,
	);
	readonly selectedSessionAtom = atomWithObservable(
		() => this.selectedSession$,
	);
	readonly selectedSessionReadyAtom = atomWithObservable(
		() => this.selectedSessionReady$,
	);
	readonly usableAuthorizationHeaderAtom = atomWithObservable(
		() => this.usableAuthorizationHeader$,
	);
	readonly isAuthenticatedAtom = atomWithObservable(
		() => this.isAuthenticated$,
	);
	private disposed = false;

	constructor() {
		this.settingsService.settings$
			.pipe(map(selectAuthSettings), takeUntil(this.destroy$))
			.subscribe((selectors) => {
				this.selectorsSubject.next(selectors);
			});

		combineLatest([this.selectors$, this.endpointSnapshot$])
			.pipe(
				map(([selectors, endpointSnapshot]) =>
					resolveHandleRegistryInputs({
						selectors,
						endpointSnapshot,
					}),
				),
				distinctUntilChanged(areHandleRegistryInputsEqual),
				concatMap((selectors) => this.reconcileHandleRegistry(selectors)),
				takeUntil(this.destroy$),
			)
			.subscribe();

		this.handles$
			.pipe(
				switchMap((handles) => observeHandleRegistryState(handles)),
				distinctUntilChanged((left, right) => isEqual(left, right)),
				takeUntil(this.destroy$),
			)
			.subscribe((sourceStates) => {
				this.sourceStatesSubject.next(sourceStates);
			});

		combineLatest([this.selectors$, this.handles$, this.sourceStates$])
			.pipe(takeUntil(this.destroy$))
			.subscribe(([selectors, handles, sourceStates]) => {
				void this.autoSynchronizeSelectedSource(
					selectors,
					handles,
					sourceStates,
				).catch(() => undefined);
			});

		this.handles$
			.pipe(
				switchMap((handles) => observeClientSessions(handles)),
				distinctUntilChanged((left, right) => isEqual(left, right)),
				takeUntil(this.destroy$),
			)
			.subscribe((sessions) => {
				this.sessionsSubject.next(sessions);
			});

		this.destroyRef.onDestroy(() => {
			this.finalizeDispose();
		});
	}

	async ensureReady(): Promise<void> {
		if (this.isClosed()) {
			throw new Error("AuthService has been disposed");
		}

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

	async whenSelectedSessionReady(): Promise<AuthSourceSessionView | null> {
		return firstValueFrom(
			this.selectedSession$.pipe(
				takeUntil(this.destroy$),
				throwIfEmpty(() => new Error("AuthService has been disposed")),
			),
		);
	}

	async whenUsableAuthorizationHeaderReady(): Promise<string | null> {
		return firstValueFrom(
			this.usableAuthorizationHeader$.pipe(
				takeUntil(this.destroy$),
				throwIfEmpty(() => new Error("AuthService has been disposed")),
			),
		);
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
		return this.handlesSubject._internal.peekState().hasValue
			? this.handlesSubject._internal.peek()
			: {};
	}

	private _getSourceStates(): Record<string, AuthSourceRuntimeState> {
		return this.sourceStatesSubject._internal.peekState().hasValue
			? this.sourceStatesSubject._internal.peek()
			: {};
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

			const selectedRuntimeState = this._getSourceStates()[selectedAuthSource];
			if (
				selectedRuntimeState?.phase === AuthSourceRuntimePhase.Ready ||
				selectedRuntimeState?.phase === AuthSourceRuntimePhase.Error
			) {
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
		sourceStates: Record<string, AuthSourceRuntimeState>,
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

		const selectedRuntimeState = sourceStates[selectedAuthSource];
		if (!selectedRuntimeState) {
			return;
		}

		if (selectedRuntimeState.phase !== AuthSourceRuntimePhase.Idle) {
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
		client.login();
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

	private async reconcileHandleRegistry(
		selectors: HandleRegistryInputs,
	): Promise<void> {
		const currentHandlesState = this.handlesSubject._internal.peekState();
		const currentHandles = currentHandlesState.hasValue
			? currentHandlesState.value
			: {};

		if (!isAppCoreClientSettingsConfigured(selectors.settings)) {
			if (!currentHandlesState.hasValue) {
				this.handlesSubject.next({});
			}

			if (Object.keys(currentHandles).length === 0) {
				return;
			}

			await Promise.allSettled(
				Object.values(currentHandles).map((handle) => this.clearHandle(handle)),
			);
			this.handlesSubject.next({});
			this.sourceStatesSubject.next({});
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

		for (const source of selectors.enabledAuthSources) {
			if (nextHandles[source]) {
				continue;
			}

			nextHandles[source] = this.clientFactory.createClient({
				source,
				settings: selectors.settings,
				endpointSnapshot$: this.endpointSnapshot$,
			});
		}

		const orderedHandles = orderHandlesBySources(
			selectors.enabledAuthSources,
			nextHandles,
		);

		if (
			!currentHandlesState.hasValue ||
			!areHandleRegistriesEqual(currentHandles, orderedHandles)
		) {
			this.handlesSubject.next(orderedHandles);
		}
	}

	private async clearHandle(handle: AmagiAuthClient): Promise<void> {
		try {
			await handle.logout();
		} finally {
			handle.dispose?.();
		}
	}

	private finalizeDispose(): void {
		if (this.disposed) {
			return;
		}

		this.disposed = true;
		for (const handle of Object.values(this._getHandles())) {
			handle.dispose?.();
		}
	}
}

export function provideAuthService(): FactoryProvider {
	return {
		provide: APP_CORE_AUTH_SERVICE,
		useFactory: (injector: Injector) =>
			runInInjectionContext(injector, () => new AuthService()),
		deps: [Injector],
	};
}

export function provideAuth(_options: ProvideAuthOptions = {}): Provider[] {
	return [
		provideAuthService(),
		provideAppInitializer(() => {
			const authService = inject<AuthService>(APP_CORE_AUTH_SERVICE);
			authService.init$.next();
		}),
	];
}
