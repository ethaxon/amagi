import { Badge } from "@ethaxon/amagi-app-core/components/ui/badge";
import { Button } from "@ethaxon/amagi-app-core/components/ui/button";
import { LogIn, LogOut, ShieldCheck } from "lucide-react";
import {
	AuthSourceSessionStatus,
	type AuthSourceSessionView,
} from "../../infra/auth";

export function SessionManagementSection({
	authSessions,
	enabledAuthSources,
	metaReachable,
	onLogin,
	onLogout,
	onSelectSource,
	selectedSession,
	selectedSource,
}: {
	authSessions: Record<string, AuthSourceSessionView>;
	enabledAuthSources: string[];
	metaReachable: boolean;
	onLogin: (source: string) => void;
	onLogout: (source: string) => void;
	onSelectSource: (source: string) => void;
	selectedSession: AuthSourceSessionView | null;
	selectedSource: string | null;
}) {
	const sessions = enabledAuthSources.map((source) => {
		const session = authSessions[source];
		return {
			displayName: session?.displayName ?? source,
			isAuthenticated:
				session?.status === AuthSourceSessionStatus.Authenticated,
			message: session?.message ?? null,
			source,
			status: session?.status ?? AuthSourceSessionStatus.Unknown,
		};
	});

	return (
		<section className="space-y-3" data-section="session-management">
			<div className="space-y-1">
				<h3 className="font-semibold text-foreground text-sm">
					Session management
				</h3>
				<p className="text-muted-foreground text-xs">
					{metaReachable
						? "Switch the active session, sign in, or log out per source."
						: "Check the server connection to enable session controls."}
				</p>
			</div>
			<div className="rounded-xl border border-border/70 bg-muted/30 px-4 py-3 text-sm">
				<p className="font-medium">Current session</p>
				<p className="mt-1 text-muted-foreground">
					{selectedSession?.status === AuthSourceSessionStatus.Authenticated
						? `${selectedSession.displayName} (${selectedSession.source})${
								selectedSession.subject
									? ` - subject ${selectedSession.subject}`
									: ""
							}`
						: "No current selected session."}
				</p>
				{selectedSession?.message ? (
					<p className="mt-1 text-muted-foreground text-xs">
						{selectedSession.message}
					</p>
				) : null}
			</div>
			<fieldset
				aria-label="Session switcher"
				className="space-y-2"
				disabled={!metaReachable}
			>
				{sessions.length === 0 ? (
					<p className="rounded-xl border border-dashed border-border/70 px-4 py-3 text-sm text-muted-foreground">
						No source is enabled yet. Open Auth source management below to
						enable one.
					</p>
				) : (
					sessions.map((row) => (
						<div
							className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 px-3 py-2 text-sm"
							key={row.source}
						>
							<div className="min-w-0">
								<p className="truncate font-medium">
									{row.displayName}{" "}
									{row.source === selectedSource ? (
										<Badge variant="default">Selected</Badge>
									) : null}
								</p>
								<p className="truncate text-muted-foreground text-xs">
									{row.isAuthenticated ? "Signed in" : "Signed out"}
									{row.message ? ` - ${row.message}` : ""}
								</p>
							</div>
							<div className="flex flex-wrap items-center gap-2">
								{row.isAuthenticated ? (
									<>
										<Button
											disabled={!metaReachable || row.source === selectedSource}
											onClick={() => onSelectSource(row.source)}
											size="sm"
											type="button"
											variant="secondary"
										>
											<ShieldCheck className="size-4" />
											Use this session
										</Button>
										<Button
											disabled={!metaReachable}
											onClick={() => onLogout(row.source)}
											size="sm"
											type="button"
											variant="ghost"
										>
											<LogOut className="size-4" />
											Logout
										</Button>
									</>
								) : (
									<Button
										disabled={!metaReachable}
										onClick={() => onLogin(row.source)}
										size="sm"
										type="button"
										variant="outline"
									>
										<LogIn className="size-4" />
										Login
									</Button>
								)}
							</div>
						</div>
					))
				)}
			</fieldset>
		</section>
	);
}
