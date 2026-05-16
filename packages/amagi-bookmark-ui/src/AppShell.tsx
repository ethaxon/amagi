import {
	BookOpen,
	FolderTree,
	RefreshCw,
	Search,
	Settings,
	Shield,
	Shuffle,
	UploadCloud,
} from "lucide-react";
import type { ReactNode } from "react";

import { Badge, Button, cn } from "./primitives";

export type AmagiRouteIcon =
	| "libraries"
	| "search"
	| "sync"
	| "transfers"
	| "settings"
	| "native-transfer"
	| "vault"
	| "conflicts";

export type AmagiAppShellRoute = {
	id: string;
	label: string;
	icon?: AmagiRouteIcon;
	description?: string;
	disabled?: boolean;
	badge?: string;
};

export type AmagiAppShellProps = {
	title: string;
	subtitle?: ReactNode;
	routes: AmagiAppShellRoute[];
	activeRouteId: string;
	onNavigate?: (routeId: string) => void;
	children: ReactNode;
	toolbar?: ReactNode;
	inspector?: ReactNode;
	footer?: ReactNode;
	variant?: "wide" | "compact";
	className?: string;
};

export function AmagiAppShell({
	title,
	subtitle,
	routes,
	activeRouteId,
	onNavigate,
	children,
	toolbar,
	inspector,
	footer,
	variant = "wide",
	className,
}: AmagiAppShellProps) {
	const activeRoute = routes.find((route) => route.id === activeRouteId);

	return (
		<div
			className={cn(
				"amagi-app-shell",
				`amagi-app-shell--${variant}`,
				className,
			)}
		>
			<header className="amagi-app-shell__header">
				<div>
					<p className="amagi-eyebrow">Amagi</p>
					<h1>{title}</h1>
					{subtitle ? (
						<div className="amagi-app-shell__subtitle">{subtitle}</div>
					) : null}
				</div>
				{toolbar ? (
					<div className="amagi-app-shell__toolbar">{toolbar}</div>
				) : null}
			</header>
			<div
				className={cn(
					"amagi-app-shell__body",
					inspector ? "amagi-app-shell__body--with-inspector" : null,
				)}
			>
				<nav aria-label="Primary" className="amagi-app-shell__nav">
					{routes.map((route) => (
						<Button
							aria-current={route.id === activeRouteId ? "page" : undefined}
							className="amagi-app-shell__nav-item h-auto min-h-11 shrink whitespace-normal"
							disabled={route.disabled}
							key={route.id}
							onClick={() => onNavigate?.(route.id)}
							type="button"
							variant={route.id === activeRouteId ? "secondary" : "ghost"}
						>
							<RouteIcon icon={route.icon} />
							<span className="amagi-app-shell__nav-label">
								<span className="amagi-app-shell__nav-text">{route.label}</span>
								{route.description ? (
									<small className="amagi-app-shell__nav-description">
										{route.description}
									</small>
								) : null}
							</span>
							{route.badge ? (
								<Badge variant="secondary">{route.badge}</Badge>
							) : null}
						</Button>
					))}
				</nav>
				<main className="amagi-app-shell__main">
					{activeRoute ? (
						<div className="amagi-app-shell__route-title">
							<h2>{activeRoute.label}</h2>
							{activeRoute.description ? (
								<p>{activeRoute.description}</p>
							) : null}
						</div>
					) : null}
					{children}
				</main>
				{inspector ? (
					<aside className="amagi-app-shell__inspector">{inspector}</aside>
				) : null}
			</div>
			{footer ? (
				<footer className="amagi-app-shell__footer">{footer}</footer>
			) : null}
		</div>
	);
}

function RouteIcon({ icon }: { icon?: AmagiRouteIcon }) {
	const size = 17;
	switch (icon) {
		case "libraries":
			return <FolderTree aria-hidden="true" size={size} />;
		case "search":
			return <Search aria-hidden="true" size={size} />;
		case "sync":
			return <RefreshCw aria-hidden="true" size={size} />;
		case "transfers":
			return <UploadCloud aria-hidden="true" size={size} />;
		case "settings":
			return <Settings aria-hidden="true" size={size} />;
		case "native-transfer":
			return <Shuffle aria-hidden="true" size={size} />;
		case "vault":
			return <Shield aria-hidden="true" size={size} />;
		case "conflicts":
			return <BookOpen aria-hidden="true" size={size} />;
		default:
			return <BookOpen aria-hidden="true" size={size} />;
	}
}
