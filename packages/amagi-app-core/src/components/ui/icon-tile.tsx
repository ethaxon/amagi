import type { JSX } from "@solidjs/web";

export const IconTileTone = {
	Neutral: "neutral",
	Seafoam: "seafoam",
	Brass: "brass",
	Brick: "brick",
} as const;

export type IconTileTone = (typeof IconTileTone)[keyof typeof IconTileTone];

/**
 * Soft square behind an icon or initial. `sm` leads dense rows, `md` two-line
 * rows and headers, `lg` the opening of a page or empty state.
 */
export function IconTile(props: {
	tone?: IconTileTone;
	size?: "sm" | "md" | "lg";
	ref?: (element: HTMLSpanElement) => void;
	children?: JSX.Element;
}) {
	return (
		<span
			aria-hidden="true"
			class="icon-tile"
			data-size={props.size ?? "md"}
			ref={(element) => props.ref?.(element)}
			data-tone={props.tone ?? IconTileTone.Neutral}
		>
			{props.children}
		</span>
	);
}
