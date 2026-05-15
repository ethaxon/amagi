import { cva, type VariantProps } from "class-variance-authority";
import type { ReactNode } from "react";

export function cn(...values: Array<string | false | null | undefined>) {
	return values.filter(Boolean).join(" ");
}

export function Card({
	title,
	children,
}: {
	title: string;
	children: ReactNode;
}) {
	return (
		<div className="rounded-md border border-slate-200 bg-white p-4 shadow-sm">
			<h2 className="mb-3 text-base font-semibold text-slate-950">{title}</h2>
			{children}
		</div>
	);
}

export function Button({
	children,
	type = "button",
	variant = "secondary",
	onClick,
	disabled,
}: {
	children: ReactNode;
	type?: "button" | "submit";
	onClick?: () => void;
	disabled?: boolean;
} & VariantProps<typeof buttonVariants>) {
	return (
		<button
			type={type}
			className={buttonVariants({ variant })}
			disabled={disabled}
			onClick={onClick}
		>
			{children}
		</button>
	);
}

const buttonVariants = cva(
	"rounded-md border px-3 py-1.5 font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50",
	{
		variants: {
			variant: {
				secondary: "border-slate-300 bg-white text-slate-800 hover:bg-slate-50",
				destructive: "border-red-700 bg-red-600 text-white hover:bg-red-700",
				ghost:
					"border-transparent bg-transparent text-slate-700 hover:bg-slate-100",
			},
		},
		defaultVariants: {
			variant: "secondary",
		},
	},
);

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
	return (
		<input
			{...props}
			className={cn(
				"rounded-md border border-slate-300 px-2 py-1 text-slate-900",
				props.className,
			)}
		/>
	);
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
	return (
		<select
			{...props}
			className={cn(
				"rounded-md border border-slate-300 px-2 py-1 text-slate-900",
				props.className,
			)}
		/>
	);
}

export function Field({
	label,
	children,
}: {
	label: string;
	children: ReactNode;
}) {
	return (
		<div className="grid gap-1">
			<span className="text-xs font-medium uppercase text-slate-500">
				{label}
			</span>
			{children}
		</div>
	);
}
