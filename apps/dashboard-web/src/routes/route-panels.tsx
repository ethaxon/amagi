import type { DashboardRouteId } from "../app/route-model";

export type DashboardRoutePanelProps = {
	authStatus: string;
	canCallDashboardApi: boolean;
	libraryCount: number;
	profileCount: number;
	routeId: DashboardRouteId;
	selectedProfileName: string | null;
};

export function DashboardRoutePanel({
	authStatus,
	canCallDashboardApi,
	libraryCount,
	profileCount,
	routeId,
	selectedProfileName,
}: DashboardRoutePanelProps) {
	if (routeId === "settings") {
		return (
			<RouteCard eyebrow="Settings" title="Connection and auth controls">
				<p className="panel-copy">
					API URL, OIDC source, login, logout, and advanced dev bearer fallback
					remain available in the Libraries route while the settings form is
					being split into dedicated route modules.
				</p>
				<div className="amagi-metric-grid">
					<Metric label="auth state" value={authStatus} />
					<Metric
						label="dashboard API"
						value={canCallDashboardApi ? "ready" : "locked"}
					/>
					<Metric label="loaded libraries" value={libraryCount} />
				</div>
			</RouteCard>
		);
	}

	if (routeId === "sync") {
		return (
			<RouteCard eyebrow="Sync" title="Manual sync policy entry">
				<p className="panel-copy">
					Loaded sync profiles are now reachable from the route shell. Select
					Libraries to edit the current profile until the profile editor is
					extracted into this page.
				</p>
				<div className="amagi-metric-grid">
					<Metric label="profiles loaded" value={profileCount} />
					<Metric
						label="selected profile"
						value={selectedProfileName ?? "none"}
					/>
					<Metric label="sync mode" value="manual" />
				</div>
			</RouteCard>
		);
	}

	if (routeId === "transfers") {
		return (
			<RouteCard eyebrow="Transfers" title="HTML import and export">
				<p className="panel-copy">
					HTML transfer controls are mounted inside the shared BookmarkManager
					and remain available from Libraries while route modules are split.
				</p>
			</RouteCard>
		);
	}

	if (routeId === "search") {
		return (
			<RouteCard eyebrow="Search" title="Bookmark search">
				<p className="panel-copy">
					Search will be promoted from loaded tree filtering into a dedicated
					route. The shell and state boundary are ready for that extraction.
				</p>
			</RouteCard>
		);
	}

	return (
		<RouteCard eyebrow="Reserved" title={routeId}>
			<p className="panel-copy">
				This route is intentionally disabled or placeholder-only in Iter18.
			</p>
		</RouteCard>
	);
}

function RouteCard({
	children,
	eyebrow,
	title,
}: {
	children: React.ReactNode;
	eyebrow: string;
	title: string;
}) {
	return (
		<section className="amagi-route-stack">
			<div className="panel">
				<p className="eyebrow">{eyebrow}</p>
				<h2>{title}</h2>
				{children}
			</div>
		</section>
	);
}

function Metric({ label, value }: { label: string; value: React.ReactNode }) {
	return (
		<div className="amagi-metric">
			<strong>{value}</strong>
			<span>{label}</span>
		</div>
	);
}
