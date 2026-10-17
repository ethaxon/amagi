import { isEqual } from "es-toolkit";
import type { Observable } from "rxjs";
import {
	catchError,
	concatMap,
	defaultIfEmpty,
	distinctUntilChanged,
	firstValueFrom,
	map,
	of,
	Subject,
	takeUntil,
	throwIfEmpty,
} from "rxjs";
import { type AppCoreDestroyRef, ScopedService } from "../app/destroy-ref";
import {
	type InitializerType,
	initializedToObservable,
} from "../app/initializer";
import type { StorageService } from "../storage/service";
import { makeSubjectAutoDisposable, PeekableReplaySubject } from "../utils/rx";
import type { ClientSettingsV1 } from "./core";
import { emptyClientSettings, normalizeAppCoreClientSettings } from "./utils";

export interface SettingsPersistenceFailure {
	settings: ClientSettingsV1;
	error: unknown;
}

export type AppCoreSettingsInitializer = InitializerType<
	ClientSettingsV1 | null | undefined
>;

export const APP_CORE_CLIENT_SETTINGS_STORAGE_KEY = "amagi.client.settings";

interface SettingsDependencies {
	destroyRef: AppCoreDestroyRef;
	storageService: StorageService;
}

export class SettingsService extends ScopedService<SettingsDependencies> {
	private readonly destroy$ = this.destroyRef.destroyed$;
	readonly init$ = new Subject<AppCoreSettingsInitializer | undefined>();
	private readonly persistenceRequestsSubject = new Subject<ClientSettingsV1>();
	private readonly persistenceFailuresSubject =
		new Subject<SettingsPersistenceFailure>();
	private readonly settingsSubject = makeSubjectAutoDisposable(
		new PeekableReplaySubject<ClientSettingsV1>(1),
		this.destroyRef,
	);
	readonly settings$ = this.settingsSubject
		.asObservable()
		.pipe(distinctUntilChanged<ClientSettingsV1>(isEqual));
	readonly apiBaseUrl$ = this.settings$.pipe(
		map((settings) => settings.apiBaseUrl),
	);
	readonly enabledAuthSources$ = this.settings$.pipe(
		map((settings) => settings.enabledAuthSources),
	);
	readonly selectedAuthSource$ = this.settings$.pipe(
		map((settings) => settings.selectedAuthSource),
	);
	readonly logLevel$ = this.settings$.pipe(
		map((settings) => settings.logLevel),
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

	async whenSettingsReady(): Promise<ClientSettingsV1> {
		return firstValueFrom(
			this.settings$.pipe(
				takeUntil(this.destroy$),
				throwIfEmpty(() => new Error("SettingsService has been disposed")),
			),
		);
	}

	async replaceSettings(next: ClientSettingsV1): Promise<void> {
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

	async updateLogLevel(logLevel: ClientSettingsV1["logLevel"]): Promise<void> {
		return this.updateSettings((current) => ({
			...current,
			logLevel,
		}));
	}

	private async persistSettingsBestEffort(
		settings: ClientSettingsV1,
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
		update: (current: ClientSettingsV1) => ClientSettingsV1,
	): void {
		this.commitSettings(update(this.settingsSubject._internal.peek()));
	}

	async updateSettings(
		update: (current: ClientSettingsV1) => ClientSettingsV1,
	): Promise<void> {
		if (!this._hasSettingsReady()) {
			await this.whenSettingsReady();
		}
		this._updateSettings(update);
	}

	private applyExternalSettings(next: ClientSettingsV1): void {
		this.applySettingsSnapshot(normalizeAppCoreClientSettings(next));
	}

	private commitSettings(next: ClientSettingsV1): void {
		const normalized = normalizeAppCoreClientSettings(next);
		this.applySettingsSnapshot(normalized);
		this.persistenceRequestsSubject.next(normalized);
	}

	private applySettingsSnapshot(settings: ClientSettingsV1) {
		this.settingsSubject.next(settings);
	}

	private createInitialization$(
		initializer?: AppCoreSettingsInitializer,
	): Observable<void> {
		return initializedToObservable(
			(initializer ?? this.createStorageInitializer())(),
		).pipe(
			takeUntil(this.destroy$),
			defaultIfEmpty(emptyClientSettings),
			concatMap((data) => {
				this.applyExternalSettings(data ?? emptyClientSettings);
				return of(undefined);
			}),
			catchError(() => of(undefined)),
		);
	}

	private createStorageInitializer(): AppCoreSettingsInitializer {
		return () =>
			this.deps.storageService.local.getJson<ClientSettingsV1>(
				APP_CORE_CLIENT_SETTINGS_STORAGE_KEY,
			);
	}
}
