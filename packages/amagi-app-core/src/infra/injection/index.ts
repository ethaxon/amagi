import type { InjectionToken, Injector, Type } from "injection-js";

export const VoidInjector: Injector = {
	get: <T>(_token: Type<T> | InjectionToken<T>, _notFoundValue?: T): T => {
		throw new Error("Please use a real-world injector instead of VoidInjector");
	},
};
