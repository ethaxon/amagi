import { ArrowRight } from "@lucide/solid";
import { Link } from "@tanstack/solid-router";
import { Show } from "solid-js";

export interface RoutePlaceholderProps {
	title: string;
	description: string;
	eyebrow?: string;
	ctaHref?: string;
	ctaLabel?: string;
}

export function RoutePlaceholder(props: RoutePlaceholderProps) {
	return (
		<div class="space-y-6">
			<div class="space-y-2">
				<Show when={props.eyebrow}>
					{(eyebrow) => (
						<p class="font-medium text-[0.7rem] tracking-[0.24em] text-base-content/60 uppercase">
							{eyebrow()}
						</p>
					)}
				</Show>
				<h1 class="font-heading font-semibold text-3xl tracking-tight">
					{props.title}
				</h1>
				<p class="max-w-2xl text-base-content/70">{props.description}</p>
			</div>
			<div class="card border border-dashed border-base-300 bg-base-100/70">
				<div class="card-body gap-4">
					<div class="space-y-1">
						<h2 class="card-title text-lg">Dashboard-first rebuild</h2>
						<p class="text-base-content/70 text-sm">
							This route now has a formal shell, guard, and navigation slot. The
							next pass wires its data layer into the new core package instead
							of the old shared app.
						</p>
					</div>
					<Show when={props.ctaHref && props.ctaLabel}>
						<div class="card-actions">
							<Link class="btn btn-primary btn-sm" to={props.ctaHref ?? "/"}>
								{props.ctaLabel}
								<ArrowRight class="size-4" />
							</Link>
						</div>
					</Show>
				</div>
			</div>
		</div>
	);
}
