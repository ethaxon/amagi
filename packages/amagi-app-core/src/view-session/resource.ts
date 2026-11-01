import type { StandardSchemaV1 } from "@standard-schema/spec";
import { type } from "arktype";
import { isEqual } from "es-toolkit/predicate";
import { BehaviorSubject } from "rxjs";

export const viewResourceOwnerSchema = type({
	kind: "'route'",
	matchId: "string",
}).or({ kind: "'session'" });
export type ViewResourceOwner = typeof viewResourceOwnerSchema.infer;
export type ViewKey = string | readonly (string | null)[];

export interface ViewResourceKey {
	owner: ViewResourceOwner;
	key: ViewKey;
}

/** A value shared by bindings to the same owner and key. Undefined means absent. */
export class ViewResource<T> {
	private readonly state = new BehaviorSubject<T | undefined>(undefined);
	readonly value$ = this.state.asObservable();
	private restoring?: symbol;
	private disposed = false;

	constructor(
		private readonly options: {
			schema: StandardSchemaV1<unknown, T>;
			persist?: (value: T | undefined) => void;
			release?: () => void;
		},
	) {}

	get value() {
		return this.state.value;
	}

	/** Synchronous schemas must publish before the first read. A late validator
	 * cannot overwrite an edit or resurrect a released value. */
	async restore(value: unknown) {
		if (this.disposed) return;
		const token = Symbol();
		this.restoring = token;
		try {
			const validation = this.options.schema["~standard"].validate(value);
			const result =
				validation instanceof Promise ? await validation : validation;
			if (this.restoring !== token) return;
			if (result.issues || result.value === undefined) {
				this.clear();
			} else {
				this.restoring = undefined;
				this.state.next(result.value);
			}
		} catch {
			if (this.restoring === token) this.clear();
		}
	}

	set(value: T) {
		if (this.disposed || (!this.restoring && isEqual(this.value, value)))
			return;
		this.restoring = undefined;
		this.options.persist?.(value);
		this.state.next(value);
	}

	update(change: (current: T) => T) {
		const current = this.value;
		if (current !== undefined) this.set(change(current));
	}

	clear() {
		if (this.disposed || (!this.restoring && this.value === undefined)) return;
		this.restoring = undefined;
		this.options.persist?.(undefined);
		this.state.next(undefined);
	}

	/** An owner that has ended must reject late writes from its old bindings. */
	release() {
		if (this.disposed) return;
		this.clear();
		this.dispose();
		this.options.release?.();
	}

	/** Closing a surface detaches the binding without deleting its snapshot. */
	dispose() {
		this.disposed = true;
		this.restoring = undefined;
		this.state.complete();
	}
}
