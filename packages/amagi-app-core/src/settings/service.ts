import { isEqual, isPromise } from "es-toolkit/predicate";
import {
	catchError,
	concatMap,
	defaultIfEmpty,
	distinctUntilChanged,
	firstValueFrom,
	from,
	isObservable,
	map,
	type Observable,
	of,
	Subject,
	shareReplay,
	takeUntil,
	throwIfEmpty,
} from "rxjs";
import { type AppCoreDestroyRef, ScopedService } from "../app/destroy-ref";

import { makeSubjectAutoDisposable } from "../rxjs/lifetime";
import { PeekableReplaySubject } from "../rxjs/peekable-replay-subject";
import type { StorageService } from "../storage/service";
import {
	APP_CORE_CLIENT_SETTINGS_STORAGE_KEY,
	type ClientSettings,
	emptyClientSettings,
	normalizeClientSettings,
} from "./client-settings";

export { APP_CORE_CLIENT_SETTINGS_STORAGE_KEY } from "./client-settings";

export interface SettingsPersistenceFailure {
	settings: ClientSettings;
	error: unknown;
}

type InitialSettings = ClientSettings | null | undefined;
export type AppCoreSettingsInitializer = () =>
	| InitialSettings
	| Promise<InitialSettings>
	| Observable<InitialSettings>;

interface SettingsDependencies {
	destroyRef: AppCoreDestroyRef;
	storageService: StorageService;
}

export class SettingsService extends ScopedService<SettingsDependencies> {
	private readonly destroy$ = this.destroyRef.destroyed$;
	readonly init$ = new Subject<AppCoreSettingsInitializer | undefined>();
	private readonly persistenceRequestsSubject = new Subject<ClientSettings>();
	private readonly persistenceFailuresSubject =
		new Subject<SettingsPersistenceFailure>();
	private readonly settingsSubject = makeSubjectAutoDisposable(
		new PeekableReplaySubject<ClientSettings>(1),
		this.destroyRef,
	);
	readonly settings$ = this.settingsSubject
		.asObservable()
		.pipe(
			distinctUntilChanged<ClientSettings>(isEqual),
			shareReplay({ bufferSize: 1, refCount: true }),
		);
	readonly apiBaseUrl$ = this.settings$.pipe(
		map((settings) => settings.apiBaseUrl),
		distinctUntilChanged(),
		shareReplay({ bufferSize: 1, refCount: true }),
	);
	readonly enabledAuthSources$ = this.settings$.pipe(
		map((settings) => settings.enabledAuthSources),
		distinctUntilChanged(isEqual),
		shareReplay({ bufferSize: 1, refCount: true }),
	);
	readonly selectedAuthSource$ = this.settings$.pipe(
		map((settings) => settings.selectedAuthSource),
		distinctUntilChanged(),
		shareReplay({ bufferSize: 1, refCount: true }),
	);
	readonly logLevel$ = this.settings$.pipe(
		map((settings) => settings.logLevel),
		distinctUntilChanged(),
		shareReplay({ bufferSize: 1, refCount: true }),
	);

	readonly persistenceFailures$ =
		this.persistenceFailuresSubject.asObservable();

	constructor(deps: SettingsDependencies) {
		super(deps);
		this.init$
			.pipe(
				concatMap((initializer) => this.createInitialization$(initializer)),
				takeUntil(this.destroy$),
			)
			.subscribe();

		this.persistenceRequestsSubject
			.pipe(
				distinctUntilChanged((left, right) => isEqual(left, right)),
				concatMap((settings) => this.persistSettingsBestEffort(settings)),
				takeUntil(this.destroy$),
			)
			.subscribe();
	}

	async whenSettingsReady(): Promise<ClientSettings> {
		return firstValueFrom(
			this.settings$.pipe(
				takeUntil(this.destroy$),
				throwIfEmpty(() => new Error("SettingsService has been disposed")),
			),
		);
	}

	async replaceSettings(next: ClientSettings): Promise<void> {
		if (!this._hasSettingsReady()) {
			await this.whenSettingsReady();
		}
		this.commitSettings(next);
	}

	async updateApiBaseUrl(apiBaseUrl: string): Promise<void> {
		return this.updateSettings((current) => ({
			...current,
			apiBaseUrl,
		}));
	}

	async updateEnabledAuthSources(enabledAuthSources: string[]): Promise<void> {
		return this.updateSettings((current) => ({
			...current,
			enabledAuthSources,
		}));
	}

	async selectAuthSource(selectedAuthSource: string | null): Promise<void> {
		return this.updateSettings((current) => ({
			...current,
			selectedAuthSource,
		}));
	}

	async updateLogLevel(logLevel: ClientSettings["logLevel"]): Promise<void> {
		return this.updateSettings((current) => ({
			...current,
			logLevel,
		}));
	}

	private async persistSettingsBestEffort(
		settings: ClientSettings,
	): Promise<void> {
		try {
			await this.deps.storageService.local.setJson(
				APP_CORE_CLIENT_SETTINGS_STORAGE_KEY,
				settings,
			);
		} catch (error) {
			this.persistenceFailuresSubject.next({
				settings,
				error,
			});
		}
	}

	private _hasSettingsReady(): boolean {
		return this.settingsSubject._internal.hasValue();
	}

	private _updateSettings(
		update: (current: ClientSettings) => ClientSettings,
	): void {
		this.commitSettings(update(this.settingsSubject._internal.peek()));
	}

	async updateSettings(
		update: (current: ClientSettings) => ClientSettings,
	): Promise<void> {
		if (!this._hasSettingsReady()) {
			await this.whenSettingsReady();
		}
		this._updateSettings(update);
	}

	private applyExternalSettings(next: ClientSettings): void {
		this.applySettingsSnapshot(normalizeClientSettings(next));
	}

	private commitSettings(next: ClientSettings): void {
		const normalized = normalizeClientSettings(next);
		this.applySettingsSnapshot(normalized);
		this.persistenceRequestsSubject.next(normalized);
	}

	private applySettingsSnapshot(settings: ClientSettings) {
		this.settingsSubject.next(settings);
	}

	private createInitialization$(
		initializer?: AppCoreSettingsInitializer,
	): Observable<void> {
		const initial = initializer
			? initializer()
			: this.deps.storageService.local.getJson<ClientSettings>(
					APP_CORE_CLIENT_SETTINGS_STORAGE_KEY,
				);
		const settings$ = isObservable(initial)
			? initial
			: isPromise(initial)
				? from(initial)
				: of(initial);
		return settings$.pipe(
			takeUntil(this.destroy$),
			defaultIfEmpty(emptyClientSettings),
			concatMap((data) => {
				this.applyExternalSettings(data ?? emptyClientSettings);
				return of(undefined);
			}),
			catchError(() => of(undefined)),
		);
	}
}
