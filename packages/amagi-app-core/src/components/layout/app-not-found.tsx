import {
	type AnyRoute,
	type AnySchema,
	Link,
	type ParsedLocation,
	redirect,
} from "@tanstack/solid-router";

export function guardRouteIndexAsNotFound(
	this: AnyRoute,
	{ location }: { location: ParsedLocation<AnySchema> },
) {
	if (location.pathname.replace(/\/+$/, "") === this.id) {
		throw redirect({
			href: "/404",
			replace: true,
			reloadDocument: true,
		});
	}
}

export function AppNotFoundComponent() {
	return (
		<div class="hero min-h-[60dvh] px-4 py-12">
			<div class="hero-content text-center">
				<div class="max-w-md space-y-6">
					<div class="space-y-3">
						<h1 class="font-bold text-4xl tracking-tighter sm:text-5xl">
							404 Page Not Found
						</h1>
						<p class="text-base-content/70">
							Sorry, we couldn&#x27;t find the page you&#x27;re looking for.
						</p>
					</div>
					<Link class="btn btn-outline" to="/">
						Return to website
					</Link>
				</div>
			</div>
		</div>
	);
}
