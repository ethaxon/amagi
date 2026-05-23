import { InjectionToken } from "injection-js";
import type { Observable } from "rxjs";
import { ReplaySubject } from "rxjs";

export interface AppCoreDestroyRef {
	readonly destroyed$: Observable<void>;
	destroy(): void;
	isDestroyed(): boolean;
	onDestroy(callback: () => void): () => void;
}

class DefaultAppCoreDestroyRef implements AppCoreDestroyRef {
	private readonly destroyedSubject = new ReplaySubject<void>(1);
	readonly destroyed$ = this.destroyedSubject.asObservable();
	private destroyed = false;

	destroy(): void {
		if (this.destroyed) {
			return;
		}

		this.destroyed = true;
		this.destroyedSubject.next();
		this.destroyedSubject.complete();
	}

	isDestroyed(): boolean {
		return this.destroyed;
	}

	onDestroy(callback: () => void): () => void {
		const subscription = this.destroyed$.subscribe({
			next: callback,
		});
		return () => {
			subscription.unsubscribe();
		};
	}
}

export const APP_CORE_DESTROY_REF = new InjectionToken<AppCoreDestroyRef>(
	"APP_CORE_DESTROY_REF",
);

export function createAppCoreDestroyRef(): AppCoreDestroyRef {
	return new DefaultAppCoreDestroyRef();
}
