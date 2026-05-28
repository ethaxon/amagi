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
import { isEqual } from "es-toolkit";
import type { Observable } from "rxjs";
import {
	catchError,
	concatMap,
	defaultIfEmpty,
	distinctUntilChanged,
	firstValueFrom,
	of,
	Subject,
	takeUntil,
	throwIfEmpty,
} from "rxjs";
import { type InitializerType, initializedToObservable } from "../app";
import { APP_CORE_DESTROY_REF } from "../app/destroy-ref";
import { provideAppInitializer } from "../app/initializer";
import {
	APP_CORE_STORAGE_SERVICE,
	type StorageService,
} from "../storage/service";
import { makeSubjectAutoDisposable, PeekableReplaySubject } from "../utils/rx";
import type { ClientSettingsV1 } from "./core";
import {
	emptyClientSettings,
	normalizeAppCoreClientSettings,
} from "./utils";

export interface SettingsPersistenceFailure {
	settings: ClientSettingsV1;
	error: unknown;
}

export type AppCoreSettingsInitializer = InitializerType<
	ClientSettingsV1 | null | undefined
>;

export interface ProvideSettingsOptions {
	initializer?: AppCoreSettingsInitializer;
}

export const APP_CORE_CLIENT_SETTINGS_STORAGE_KEY = "amagi.client.settings";

export const APP_CORE_SETTINGS_SERVICE = new InjectionToken<SettingsService>(
	"APP_CORE_SETTINGS_SERVICE",
);

export class SettingsService {
	private readonly destroyRef = inject(APP_CORE_DESTROY_REF);
	private readonly storageService = inject<StorageService>(
		APP_CORE_STORAGE_SERVICE,
	);
	private readonly destroy$ = this.destroyRef.destroyed$;
	readonly init$ = new Subject<AppCoreSettingsInitializer | undefined>();
	private readonly persistenceRequestsSubject = new Subject<ClientSettingsV1>();
	private readonly persistenceFailuresSubject =
		new Subject<SettingsPersistenceFailure>();
	private readonly settingsSubject = makeSubjectAutoDisposable(
		new PeekableReplaySubject<ClientSettingsV1>(1),
		this.destroyRef,
	);
	readonly store = createStore();
	readonly settings$ = this.settingsSubject
		.asObservable()
		.pipe(distinctUntilChanged((left, right) => isEqual(left, right)));
	readonly settingsAtom = atomWithObservable(() => this.settings$);
	readonly persistenceFailures$ =
		this.persistenceFailuresSubject.asObservable();

	constructor() {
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
			await this.storageService.local.setJson(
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
			this.storageService.local.getJson<ClientSettingsV1>(
				APP_CORE_CLIENT_SETTINGS_STORAGE_KEY,
			);
	}
}

export function provideSettingsService(): FactoryProvider {
	return {
		provide: APP_CORE_SETTINGS_SERVICE,
		useFactory: (injector: Injector) =>
			runInInjectionContext(injector, () => new SettingsService()),
		deps: [Injector],
	};
}

export function provideSettings(
	options: ProvideSettingsOptions = {},
): Provider[] {
	return [
		provideSettingsService(),
		provideAppInitializer(() => {
			const service = inject<SettingsService>(APP_CORE_SETTINGS_SERVICE);
			service.init$.next(options.initializer);
		}),
	];
}
