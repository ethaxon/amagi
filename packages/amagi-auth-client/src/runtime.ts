import {
	AuthSourceSessionStatus,
	type ClientMeta,
	type ClientSettingsV1,
	ConnectionStatus,
	fetchClientMeta,
} from "./client-meta";
import type { AmagiAuthClient } from "./web";

export interface AuthSourceSessionView {
	source: string;
	displayName: string;
	status: AuthSourceSessionStatus;
	subject: string | null;
	message: string | null;
	authorizationHeader: string | null;
}

export interface ClientRuntimeSnapshot {
	settings: ClientSettingsV1;
	meta: ClientMeta | null;
	connectionStatus: ConnectionStatus;
	connectionMessage: string | null;
	sessions: Record<string, AuthSourceSessionView>;
	currentAuthSelection: string | null;
}

export interface ClientRuntimeAuthClientHandle {
	readonly source: string;
	readonly client: AmagiAuthClient;
	dispose?(): void;
}

export interface CreateClientRuntimeOptions {
	initialSettings: ClientSettingsV1;
	createAuthClient: (source: string) => ClientRuntimeAuthClientHandle;
	persistSettings?: (settings: ClientSettingsV1) => void | Promise<void>;
	fetchImpl?: typeof fetch;
}

export interface ClientRuntime {
	getSnapshot(): ClientRuntimeSnapshot;
	subscribe(listener: (snapshot: ClientRuntimeSnapshot) => void): () => void;
	getAuthClient(source: string): AmagiAuthClient | null;
	authorizationHeader(): string | null;
	updateSettings(next: ClientSettingsV1): Promise<void>;
	selectSource(source: string | null): void;
	refreshMeta(): Promise<ClientMeta | null>;
	ensureReady(): Promise<void>;
	login(source: string): Promise<void>;
	logout(source: string): Promise<void>;
	dispose(): void;
}

export function createClientRuntime(
	options: CreateClientRuntimeOptions,
): ClientRuntime {
	const handles = new Map<string, ClientRuntimeAuthClientHandle>();
	const listeners = new Set<(snapshot: ClientRuntimeSnapshot) => void>();
	let settings = options.initialSettings;
	let meta: ClientMeta | null = null;
	let connectionStatus: ConnectionStatus = ConnectionStatus.Unknown;
	let connectionMessage: string | null = null;
	const sessions = new Map<string, AuthSourceSessionView>();
	let currentSnapshot: ClientRuntimeSnapshot;

	function normalizeSettings(next: ClientSettingsV1): ClientSettingsV1 {
		const enabledAuthSources = Array.from(
			new Set(
				next.enabledAuthSources.map((source) => source.trim()).filter(Boolean),
			),
		);
		const selectedAuthSource =
			next.selectedAuthSource &&
			enabledAuthSources.includes(next.selectedAuthSource)
				? next.selectedAuthSource
				: (enabledAuthSources[0] ?? null);
		return {
			...next,
			apiBaseUrl: next.apiBaseUrl.trim(),
			enabledAuthSources,
			selectedAuthSource,
		};
	}

	function buildSession(source: string): AuthSourceSessionView {
		const existing = sessions.get(source);
		const handle = handles.get(source);
		const metaEntry = meta?.oidcSources.find(
			(entry) => entry.source === source,
		);
		const displayName = metaEntry?.displayName ?? source;
		if (!handle) {
			return {
				source,
				displayName,
				status: AuthSourceSessionStatus.Unknown,
				subject: null,
				message: null,
				authorizationHeader: null,
			};
		}
		const header = handle.client.authorizationHeader();
		const snapshot = handle.client.authSnapshot();
		const authenticated = header !== null && snapshot !== null;
		return {
			source,
			displayName,
			status: authenticated
				? AuthSourceSessionStatus.Authenticated
				: existing?.status === AuthSourceSessionStatus.Authenticating
					? AuthSourceSessionStatus.Authenticating
					: AuthSourceSessionStatus.Unauthenticated,
			subject: authenticated && snapshot ? readSubject(snapshot) : null,
			message: existing?.message ?? null,
			authorizationHeader: header,
		};
	}

	function ensureHandle(source: string): ClientRuntimeAuthClientHandle {
		let handle = handles.get(source);
		if (!handle) {
			handle = options.createAuthClient(source);
			handles.set(source, handle);
		}
		return handle;
	}

	function disposeHandle(source: string) {
		const handle = handles.get(source);
		if (handle) {
			handle.dispose?.();
			handles.delete(source);
		}
		sessions.delete(source);
	}

	async function clearHandle(source: string) {
		const handle = handles.get(source);
		if (!handle) {
			sessions.delete(source);
			return;
		}
		try {
			await handle.client.logout();
		} finally {
			disposeHandle(source);
		}
	}

	function rebuildSessions() {
		for (const source of settings.enabledAuthSources) {
			sessions.set(source, buildSession(source));
		}
		for (const source of Array.from(sessions.keys())) {
			if (!settings.enabledAuthSources.includes(source)) {
				disposeHandle(source);
			}
		}
	}

	function snapshot(): ClientRuntimeSnapshot {
		const sessionsRecord: Record<string, AuthSourceSessionView> = {};
		for (const [source, view] of sessions) {
			sessionsRecord[source] = view;
		}
		return {
			settings,
			meta,
			connectionStatus,
			connectionMessage,
			sessions: sessionsRecord,
			currentAuthSelection: settings.selectedAuthSource,
		};
	}

	function emit() {
		const snap = snapshot();
		currentSnapshot = snap;
		for (const listener of listeners) {
			listener(snap);
		}
	}

	function setSessionMessage(source: string, message: string | null) {
		const view = sessions.get(source);
		if (view) {
			sessions.set(source, { ...view, message });
		}
	}

	function setSessionStatus(source: string, status: AuthSourceSessionStatus) {
		const view = sessions.get(source) ?? buildSession(source);
		sessions.set(source, { ...view, status });
	}

	settings = normalizeSettings(settings);
	rebuildSessions();
	currentSnapshot = snapshot();

	return {
		getSnapshot() {
			return currentSnapshot;
		},
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		getAuthClient(source) {
			return handles.get(source)?.client ?? null;
		},
		authorizationHeader() {
			const selected = settings.selectedAuthSource;
			if (!selected) {
				return null;
			}
			return handles.get(selected)?.client.authorizationHeader() ?? null;
		},
		async updateSettings(next) {
			const normalizedNext = normalizeSettings(next);
			const previous = settings;
			const removedSources = previous.enabledAuthSources.filter(
				(source) => !normalizedNext.enabledAuthSources.includes(source),
			);
			const apiBaseUrlChanged =
				previous.apiBaseUrl !== normalizedNext.apiBaseUrl;

			if (apiBaseUrlChanged) {
				for (const source of Array.from(handles.keys())) {
					await clearHandle(source);
				}
				meta = null;
				connectionStatus = ConnectionStatus.Unknown;
				connectionMessage = null;
			} else {
				for (const source of removedSources) {
					await clearHandle(source);
				}
			}

			settings = normalizedNext;
			rebuildSessions();
			await options.persistSettings?.(normalizedNext);
			emit();
		},
		selectSource(source) {
			settings = { ...settings, selectedAuthSource: source };
			void options.persistSettings?.(settings);
			emit();
		},
		async refreshMeta() {
			connectionStatus = ConnectionStatus.Checking;
			connectionMessage = null;
			emit();
			try {
				const fetched = await fetchClientMeta({
					baseUrl: settings.apiBaseUrl,
					fetchImpl: options.fetchImpl,
				});
				meta = fetched;
				connectionStatus = ConnectionStatus.Reachable;
				connectionMessage = `Reached ${settings.apiBaseUrl}`;
				rebuildSessions();
				emit();
				return fetched;
			} catch (error) {
				meta = null;
				connectionStatus = ConnectionStatus.Unreachable;
				connectionMessage =
					error instanceof Error ? error.message : String(error);
				emit();
				return null;
			}
		},
		async ensureReady() {
			await Promise.all(
				settings.enabledAuthSources.map(async (source) => {
					try {
						const handle = ensureHandle(source);
						await handle.client.ensureReady();
						sessions.set(source, buildSession(source));
					} catch (error) {
						setSessionStatus(source, AuthSourceSessionStatus.Error);
						setSessionMessage(
							source,
							error instanceof Error ? error.message : String(error),
						);
					}
				}),
			);
			emit();
		},
		async login(source) {
			const handle = ensureHandle(source);
			setSessionStatus(source, AuthSourceSessionStatus.Authenticating);
			setSessionMessage(source, null);
			emit();
			handle.client.login();
		},
		async logout(source) {
			const handle = handles.get(source);
			if (!handle) {
				return;
			}
			await handle.client.logout();
			sessions.set(source, buildSession(source));
			emit();
		},
		dispose() {
			for (const source of Array.from(handles.keys())) {
				disposeHandle(source);
			}
			listeners.clear();
		},
	};
}

function readSubject(snapshot: unknown): string | null {
	if (!snapshot || typeof snapshot !== "object") {
		return null;
	}
	const metadata = (
		snapshot as { metadata?: { principal?: { subject?: unknown } } }
	).metadata;
	const subject = metadata?.principal?.subject;
	return typeof subject === "string" ? subject : null;
}
