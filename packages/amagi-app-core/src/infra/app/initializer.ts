import { isPromise } from "es-toolkit";
import {
	InjectionToken,
	type Injector,
	type Provider,
	runInInjectionContext,
} from "injection-js";
import { firstValueFrom, from, isObservable, type Observable, of } from "rxjs";

export function initializedToPromise<T>(
	result: InitializedDataType<T>,
	options?: { defaultValue: T },
): Promise<T> {
	if (isPromise(result)) {
		return result;
	}

	if (isObservable(result)) {
		if (options && "defaultValue" in options) {
			return firstValueFrom(result, {
				defaultValue: options.defaultValue,
			});
		}
		return firstValueFrom(result);
	}

	return Promise.resolve(result);
}

export function initializedToObservable<T>(
	data: InitializedDataType<T>,
): Observable<T> {
	if (isPromise(data)) {
		return from(data);
	}
	if (isObservable(data)) {
		return data;
	}
	return of(data);
}

export type InitializedDataType<T> = Promise<T> | Observable<T> | T;
export type InitializerType<T> = () => InitializedDataType<T>;

export type AppInitializer = InitializerType<unknown>;

export const APP_CORE_APP_INITIALIZER = new InjectionToken<
	ReadonlyArray<AppInitializer>
>("APP_CORE_APP_INITIALIZER");

export function provideAppInitializer(initializer: AppInitializer): Provider {
	return {
		provide: APP_CORE_APP_INITIALIZER,
		useValue: initializer,
		multi: true,
	};
}

export async function runAppInitializers(injector: Injector): Promise<void> {
	const initializers = injector.get<AppInitializer[]>(
		APP_CORE_APP_INITIALIZER,
		[],
	);
	await Promise.all(
		initializers.map((initializer) =>
			initializedToPromise(runInInjectionContext(injector, initializer), {
				defaultValue: undefined,
			}),
		),
	);
}
