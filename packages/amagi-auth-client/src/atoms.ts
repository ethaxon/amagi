import { type Atom, atom, type Getter, type Setter } from "jotai/vanilla";

import type {
	AuthSourceSessionView,
	ClientRuntime,
	ClientRuntimeSnapshot,
} from "./runtime";

export interface ClientRuntimeAtoms {
	runtimeAtom: Atom<ClientRuntime>;
	snapshotAtom: Atom<ClientRuntimeSnapshot>;
	connectionStatusAtom: Atom<ClientRuntimeSnapshot["connectionStatus"]>;
	connectionMessageAtom: Atom<ClientRuntimeSnapshot["connectionMessage"]>;
	settingsAtom: Atom<ClientRuntimeSnapshot["settings"]>;
	metaAtom: Atom<ClientRuntimeSnapshot["meta"]>;
	sessionsAtom: Atom<Record<string, AuthSourceSessionView>>;
	currentAuthSelectionAtom: Atom<ClientRuntimeSnapshot["currentAuthSelection"]>;
	sessionForSourceAtom: (source: string) => Atom<AuthSourceSessionView | null>;
}

export function createClientRuntimeAtoms(
	runtime: ClientRuntime,
): ClientRuntimeAtoms {
	const runtimeAtom = atom(runtime);

	const snapshotAtom = atom(runtime.getSnapshot());
	snapshotAtom.onMount = (set) => {
		set(runtime.getSnapshot());
		return runtime.subscribe((next) => set(next));
	};

	const settingsAtom = atom((get: Getter) => get(snapshotAtom).settings);
	const metaAtom = atom((get: Getter) => get(snapshotAtom).meta);
	const connectionStatusAtom = atom(
		(get: Getter) => get(snapshotAtom).connectionStatus,
	);
	const connectionMessageAtom = atom(
		(get: Getter) => get(snapshotAtom).connectionMessage,
	);
	const sessionsAtom = atom((get: Getter) => get(snapshotAtom).sessions);
	const currentAuthSelectionAtom = atom(
		(get: Getter) => get(snapshotAtom).currentAuthSelection,
	);

	const sessionAtomCache = new Map<
		string,
		Atom<AuthSourceSessionView | null>
	>();
	function sessionForSourceAtom(source: string) {
		const cached = sessionAtomCache.get(source);
		if (cached) {
			return cached;
		}
		const derived = atom((get: Getter) => get(sessionsAtom)[source] ?? null);
		sessionAtomCache.set(source, derived);
		return derived;
	}

	return {
		runtimeAtom,
		snapshotAtom,
		connectionStatusAtom,
		connectionMessageAtom,
		settingsAtom,
		metaAtom,
		sessionsAtom,
		currentAuthSelectionAtom,
		sessionForSourceAtom,
	};
}

export type { Setter };
