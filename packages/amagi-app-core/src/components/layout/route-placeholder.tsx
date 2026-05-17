import { Button } from "@ethaxon/amagi-app-core/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@ethaxon/amagi-app-core/components/ui/card";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";

export interface RoutePlaceholderProps {
	title: string;
	description: string;
	eyebrow?: string;
	ctaHref?: string;
	ctaLabel?: string;
}

export function RoutePlaceholder({
	ctaHref,
	ctaLabel,
	description,
	eyebrow,
	title,
}: RoutePlaceholderProps) {
	return (
		<div className="space-y-6">
			<div className="space-y-2">
				{eyebrow ? (
					<p className="font-medium text-[0.7rem] tracking-[0.24em] text-muted-foreground uppercase">
						{eyebrow}
					</p>
				) : null}
				<h1 className="font-heading text-3xl tracking-tight">{title}</h1>
				<p className="max-w-2xl text-muted-foreground">{description}</p>
			</div>
			<Card className="border-dashed bg-muted/30">
				<CardHeader>
					<CardTitle>Dashboard-first rebuild</CardTitle>
					<CardDescription>
						This route now has a formal shell, guard, and navigation slot. The
						next pass wires its data layer into the new core package instead of
						the old shared app.
					</CardDescription>
				</CardHeader>
				{ctaHref && ctaLabel ? (
					<CardContent>
						<Button asChild>
							<Link to={ctaHref}>
								{ctaLabel}
								<ArrowRight className="size-4" />
							</Link>
						</Button>
					</CardContent>
				) : null}
			</Card>
		</div>
	);
}
