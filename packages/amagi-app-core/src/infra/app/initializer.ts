import { isPromise } from "es-toolkit";
import { from, isObservable, type Observable, of } from "rxjs";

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
