import { useAppServices } from "../../app";

/** The only place the shell draws the product identity. */
export function Brand() {
	const { hostConfig } = useAppServices();
	return (
		<p class="flex min-w-0 items-baseline gap-2">
			<span class="serif font-medium text-[1.375rem] leading-none">Amagi</span>
			<span class="muted truncate text-xs">{hostConfig.surfaceName}</span>
		</p>
	);
}
