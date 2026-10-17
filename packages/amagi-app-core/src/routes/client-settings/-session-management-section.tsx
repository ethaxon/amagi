import type { AmagiAuthClient } from "@ethaxon/amagi-app-core/infra/auth";
import { useObservable } from "@ethaxon/amagi-app-core/infra/utils";
import { LogIn, LogOut, ShieldCheck } from "@lucide/solid";
import type { TokenSetAuthSnapshot } from "@securitydept/token-set-context-client/orchestration";
import { combineLatest, map, of } from "rxjs";
import { type Accessor, createMemo, For, Show } from "solid-js";

const emptySessionSourceState = {
	authorizationHeader: null as string | null,
	lastSyncError: null as string | null,
	loginInFlight: false,
	snapshot: null as TokenSetAuthSnapshot | null,
	subject: null as string | null,
	syncInFlight: false,
	syncSettled: false,
};

function useSessionSourceState(client: Accessor<AmagiAuthClient | null>) {
	return useObservable(
		() => {
			const current = client();
			if (!current) {
				return of(emptySessionSourceState);
			}
			return combineLatest({
				authorizationHeader: current.authorizationHeader$,
				lastSyncError: current.lastSyncError$,
				loginInFlight: current.loginInFlight$,
				snapshot: current.snapshot$,
				subject: current.snapshot$.pipe(
					map((snapshot) => snapshot?.metadata?.principal?.subject ?? null),
				),
				syncInFlight: current.syncInFlight$,
				syncSettled: current.syncSettled$,
			});
		},
		{ initialValue: emptySessionSourceState },
	);
}

export function SessionManagementSection(props: {
	enabledClients: Record<string, AmagiAuthClient>;
	enabledAuthSources: string[];
	metaReachable: boolean;
	oidcSources: Array<{ source: string; displayName: string }>;
	onLogin: (source: string) => void;
	onLogout: (source: string) => void;
	onSelectSource: (source: string) => void;
	selectedClient: AmagiAuthClient | null;
	selectedSource: string | null;
}) {
	const displayNameBySource = createMemo(
		() =>
			new Map(
				props.oidcSources.map((source) => [source.source, source.displayName]),
			),
	);
	const selectedClientState = useSessionSourceState(() => props.selectedClient);
	const selectedSessionAuthenticated = createMemo(() => {
		const header = selectedClientState().authorizationHeader;
		return typeof header === "string" && header.trim().length > 0;
	});
	const selectedDisplayName = createMemo(
		() =>
			(props.selectedSource
				? displayNameBySource().get(props.selectedSource)
				: null) ?? props.selectedSource,
	);

	return (
		<section class="space-y-3" data-section="session-management">
			<div class="space-y-1">
				<h3 class="font-semibold text-base-content text-sm">
					Session management
				</h3>
				<p class="text-base-content/70 text-xs">
					{props.metaReachable
						? "Switch the active session, sign in, or log out per source."
						: "Check the server connection to enable session controls."}
				</p>
			</div>
			<div class="rounded-box border border-base-300 bg-base-200/50 px-4 py-3 text-sm">
				<p class="font-medium">Current session</p>
				<p class="mt-1 text-base-content/70">
					{selectedSessionAuthenticated()
						? `${selectedDisplayName() ?? props.selectedClient?.source ?? "Selected source"} (${props.selectedClient?.source ?? props.selectedSource})${
								selectedClientState().subject
									? ` - subject ${selectedClientState().subject}`
									: ""
							}`
						: "No current selected session."}
				</p>
				<Show when={selectedClientState().lastSyncError}>
					{(error) => (
						<p class="mt-1 text-base-content/70 text-xs">{error()}</p>
					)}
				</Show>
			</div>
			<fieldset
				aria-label="Session switcher"
				class="space-y-2"
				disabled={!props.metaReachable}
			>
				<Show
					fallback={
						<p class="rounded-box border border-dashed border-base-300 px-4 py-3 text-base-content/70 text-sm">
							No source is enabled yet. Open Auth source management below to
							enable one.
						</p>
					}
					when={props.enabledAuthSources.length > 0}
				>
					<For each={props.enabledAuthSources}>
						{(source) => (
							<SessionSourceRow
								client={props.enabledClients[source] ?? null}
								displayName={displayNameBySource().get(source) ?? source}
								isSelected={source === props.selectedSource}
								metaReachable={props.metaReachable}
								onLogin={props.onLogin}
								onLogout={props.onLogout}
								onSelectSource={props.onSelectSource}
								source={source}
							/>
						)}
					</For>
				</Show>
			</fieldset>
		</section>
	);
}

function SessionSourceRow(props: {
	client: AmagiAuthClient | null;
	displayName: string;
	isSelected: boolean;
	metaReachable: boolean;
	onLogin: (source: string) => void;
	onLogout: (source: string) => void;
	onSelectSource: (source: string) => void;
	source: string;
}) {
	const state = useSessionSourceState(() => props.client);
	const isAuthenticated = createMemo(() => {
		const header = state().authorizationHeader;
		return typeof header === "string" && header.trim().length > 0;
	});

	return (
		<div class="flex flex-wrap items-center justify-between gap-2 rounded-box border border-base-300 px-3 py-2 text-sm">
			<div class="min-w-0">
				<p class="flex items-center gap-2 truncate font-medium">
					<span>{props.displayName}</span>
					<Show when={props.isSelected}>
						<span class="badge badge-primary badge-xs">Selected</span>
					</Show>
				</p>
				<p class="truncate text-base-content/70 text-xs">
					{isAuthenticated()
						? "Signed in"
						: state().loginInFlight
							? "Signing in"
							: state().lastSyncError
								? "Session error"
								: state().syncSettled
									? "Signed out"
									: state().syncInFlight
										? "Checking session"
										: "Session unknown"}
					{state().lastSyncError ? ` - ${state().lastSyncError}` : ""}
				</p>
			</div>
			<div class="flex flex-wrap items-center gap-2">
				<Show
					fallback={
						<button
							class="btn btn-outline btn-sm"
							disabled={!props.metaReachable}
							onClick={() => props.onLogin(props.source)}
							type="button"
						>
							<LogIn class="size-4" />
							Login
						</button>
					}
					when={isAuthenticated()}
				>
					<button
						class="btn btn-secondary btn-sm"
						disabled={!props.metaReachable || props.isSelected}
						onClick={() => props.onSelectSource(props.source)}
						type="button"
					>
						<ShieldCheck class="size-4" />
						Use this session
					</button>
					<button
						class="btn btn-ghost btn-sm"
						disabled={!props.metaReachable}
						onClick={() => props.onLogout(props.source)}
						type="button"
					>
						<LogOut class="size-4" />
						Logout
					</button>
				</Show>
			</div>
		</div>
	);
}
