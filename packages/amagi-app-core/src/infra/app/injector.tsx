import type { InjectionToken, Injector } from "injection-js";
import { createContext, type ReactNode, useContext } from "react";

const AppCoreInjectorContext = createContext<Injector | null>(null);

export function AppCoreInjectorProvider({
	children,
	injector,
}: {
	children: ReactNode;
	injector: Injector;
}) {
	return (
		<AppCoreInjectorContext.Provider value={injector}>
			{children}
		</AppCoreInjectorContext.Provider>
	);
}

export function useAppCoreInjector(): Injector {
	const injector = useContext(AppCoreInjectorContext);
	if (!injector) {
		throw new Error("App core injector is not available in React context.");
	}
	return injector;
}

export function useAppCoreInjection<T>(
	token: InjectionToken<T> | (new (...args: never[]) => T),
): T {
	return useAppCoreInjector().get(token as InjectionToken<T>) as T;
}
