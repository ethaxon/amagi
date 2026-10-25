export const StatusTone = {
	Ok: "ok",
	Busy: "busy",
	Error: "error",
	Idle: "idle",
} as const;

export type StatusTone = (typeof StatusTone)[keyof typeof StatusTone];

/** A state named in words; the mark's shape repeats it without relying on hue. */
export function StatusText(props: {
	tone: StatusTone;
	label: string;
	title?: string;
	class?: string;
	/** Breaks onto more lines where the label has to be read in full. */
	wrap?: boolean;
}) {
	return (
		<span
			class={["inline-flex min-w-0 items-center gap-2", props.class]}
			title={props.title}
		>
			<span
				aria-hidden="true"
				class={[
					"size-2 flex-none",
					{
						"rounded-full bg-ring": props.tone === StatusTone.Ok,
						"rounded-full border-2 border-ring border-r-transparent animate-spin":
							props.tone === StatusTone.Busy,
						"rotate-45 bg-error": props.tone === StatusTone.Error,
						"rounded-full border border-current":
							props.tone === StatusTone.Idle,
					},
				]}
			/>
			<span class={props.wrap ? "min-w-0 break-words" : "truncate"}>
				{props.label}
			</span>
		</span>
	);
}
