import type { JSX } from "@solidjs/web";
import {
	type AnyFieldApi,
	type AnyFormApi,
	type DeepKeys,
	type DeepValue,
	FieldApi,
	type FieldAsyncValidateOrFn,
	type FieldOptions,
	type FieldValidateOrFn,
	FormApi,
	type FormAsyncValidateOrFn,
	type FormOptions,
	type FormState,
	type FormValidateOrFn,
	functionalUpdate,
} from "@tanstack/form-core";
import { useSelector } from "@tanstack/solid-store";
import {
	type Accessor,
	createEffect,
	createMemo,
	createUniqueId,
	onCleanup,
} from "solid-js";

type SolidFieldProps<
	TParentData,
	TName extends DeepKeys<TParentData>,
	TData extends DeepValue<TParentData, TName> = DeepValue<TParentData, TName>,
	TOnMount extends undefined | FieldValidateOrFn<TParentData, TName, TData> =
		| undefined
		| FieldValidateOrFn<TParentData, TName, TData>,
	TOnChange extends undefined | FieldValidateOrFn<TParentData, TName, TData> =
		| undefined
		| FieldValidateOrFn<TParentData, TName, TData>,
	TOnChangeAsync extends
		| undefined
		| FieldAsyncValidateOrFn<TParentData, TName, TData> =
		| undefined
		| FieldAsyncValidateOrFn<TParentData, TName, TData>,
	TOnBlur extends undefined | FieldValidateOrFn<TParentData, TName, TData> =
		| undefined
		| FieldValidateOrFn<TParentData, TName, TData>,
	TOnBlurAsync extends
		| undefined
		| FieldAsyncValidateOrFn<TParentData, TName, TData> =
		| undefined
		| FieldAsyncValidateOrFn<TParentData, TName, TData>,
	TOnSubmit extends undefined | FieldValidateOrFn<TParentData, TName, TData> =
		| undefined
		| FieldValidateOrFn<TParentData, TName, TData>,
	TOnSubmitAsync extends
		| undefined
		| FieldAsyncValidateOrFn<TParentData, TName, TData> =
		| undefined
		| FieldAsyncValidateOrFn<TParentData, TName, TData>,
	TOnDynamic extends undefined | FieldValidateOrFn<TParentData, TName, TData> =
		| undefined
		| FieldValidateOrFn<TParentData, TName, TData>,
	TOnDynamicAsync extends
		| undefined
		| FieldAsyncValidateOrFn<TParentData, TName, TData> =
		| undefined
		| FieldAsyncValidateOrFn<TParentData, TName, TData>,
> = Omit<
	FieldOptions<
		TParentData,
		TName,
		TData,
		TOnMount,
		TOnChange,
		TOnChangeAsync,
		TOnBlur,
		TOnBlurAsync,
		TOnSubmit,
		TOnSubmitAsync,
		TOnDynamic,
		TOnDynamicAsync
	>,
	"form"
> & {
	children: (
		field: Accessor<
			FieldApi<
				TParentData,
				TName,
				TData,
				TOnMount,
				TOnChange,
				TOnChangeAsync,
				TOnBlur,
				TOnBlurAsync,
				TOnSubmit,
				TOnSubmitAsync,
				TOnDynamic,
				TOnDynamicAsync,
				// biome-ignore lint/suspicious/noExplicitAny: matches @tanstack/form-core form-level validator wildcards
				any,
				// biome-ignore lint/suspicious/noExplicitAny: matches @tanstack/form-core form-level validator wildcards
				any,
				// biome-ignore lint/suspicious/noExplicitAny: matches @tanstack/form-core form-level validator wildcards
				any,
				// biome-ignore lint/suspicious/noExplicitAny: matches @tanstack/form-core form-level validator wildcards
				any,
				// biome-ignore lint/suspicious/noExplicitAny: matches @tanstack/form-core form-level validator wildcards
				any,
				// biome-ignore lint/suspicious/noExplicitAny: matches @tanstack/form-core form-level validator wildcards
				any,
				// biome-ignore lint/suspicious/noExplicitAny: matches @tanstack/form-core form-level validator wildcards
				any,
				// biome-ignore lint/suspicious/noExplicitAny: matches @tanstack/form-core form-level validator wildcards
				any,
				// biome-ignore lint/suspicious/noExplicitAny: matches @tanstack/form-core form-level validator wildcards
				any,
				// biome-ignore lint/suspicious/noExplicitAny: matches @tanstack/form-core form-level validator wildcards
				any,
				// biome-ignore lint/suspicious/noExplicitAny: matches @tanstack/form-core form-level validator wildcards
				any
			>
		>,
	) => JSX.Element;
};

type SolidFormState<TFormData> = FormState<
	TFormData,
	// biome-ignore lint/suspicious/noExplicitAny: matches @tanstack/form-core state generics
	any,
	// biome-ignore lint/suspicious/noExplicitAny: matches @tanstack/form-core state generics
	any,
	// biome-ignore lint/suspicious/noExplicitAny: matches @tanstack/form-core state generics
	any,
	// biome-ignore lint/suspicious/noExplicitAny: matches @tanstack/form-core state generics
	any,
	// biome-ignore lint/suspicious/noExplicitAny: matches @tanstack/form-core state generics
	any,
	// biome-ignore lint/suspicious/noExplicitAny: matches @tanstack/form-core state generics
	any,
	// biome-ignore lint/suspicious/noExplicitAny: matches @tanstack/form-core state generics
	any,
	// biome-ignore lint/suspicious/noExplicitAny: matches @tanstack/form-core state generics
	any,
	// biome-ignore lint/suspicious/noExplicitAny: matches @tanstack/form-core state generics
	any,
	// biome-ignore lint/suspicious/noExplicitAny: matches @tanstack/form-core state generics
	any
>;

export type SolidFormApi<
	TFormData,
	TOnMount extends undefined | FormValidateOrFn<TFormData> = undefined,
	TOnChange extends undefined | FormValidateOrFn<TFormData> = undefined,
	TOnChangeAsync extends
		| undefined
		| FormAsyncValidateOrFn<TFormData> = undefined,
	TOnBlur extends undefined | FormValidateOrFn<TFormData> = undefined,
	TOnBlurAsync extends undefined | FormAsyncValidateOrFn<TFormData> = undefined,
	TOnSubmit extends undefined | FormValidateOrFn<TFormData> = undefined,
	TOnSubmitAsync extends
		| undefined
		| FormAsyncValidateOrFn<TFormData> = undefined,
	TOnDynamic extends undefined | FormValidateOrFn<TFormData> = undefined,
	TOnDynamicAsync extends
		| undefined
		| FormAsyncValidateOrFn<TFormData> = undefined,
	TOnServer extends undefined | FormAsyncValidateOrFn<TFormData> = undefined,
	TSubmitMeta = never,
> = FormApi<
	TFormData,
	TOnMount,
	TOnChange,
	TOnChangeAsync,
	TOnBlur,
	TOnBlurAsync,
	TOnSubmit,
	TOnSubmitAsync,
	TOnDynamic,
	TOnDynamicAsync,
	TOnServer,
	TSubmitMeta
> & {
	Field: <
		TName extends DeepKeys<TFormData>,
		TData extends DeepValue<TFormData, TName> = DeepValue<TFormData, TName>,
		TFOnMount extends undefined | FieldValidateOrFn<TFormData, TName, TData> =
			| undefined
			| FieldValidateOrFn<TFormData, TName, TData>,
		TFOnChange extends undefined | FieldValidateOrFn<TFormData, TName, TData> =
			| undefined
			| FieldValidateOrFn<TFormData, TName, TData>,
		TFOnChangeAsync extends
			| undefined
			| FieldAsyncValidateOrFn<TFormData, TName, TData> =
			| undefined
			| FieldAsyncValidateOrFn<TFormData, TName, TData>,
		TFOnBlur extends undefined | FieldValidateOrFn<TFormData, TName, TData> =
			| undefined
			| FieldValidateOrFn<TFormData, TName, TData>,
		TFOnBlurAsync extends
			| undefined
			| FieldAsyncValidateOrFn<TFormData, TName, TData> =
			| undefined
			| FieldAsyncValidateOrFn<TFormData, TName, TData>,
		TFOnSubmit extends undefined | FieldValidateOrFn<TFormData, TName, TData> =
			| undefined
			| FieldValidateOrFn<TFormData, TName, TData>,
		TFOnSubmitAsync extends
			| undefined
			| FieldAsyncValidateOrFn<TFormData, TName, TData> =
			| undefined
			| FieldAsyncValidateOrFn<TFormData, TName, TData>,
		TFOnDynamic extends undefined | FieldValidateOrFn<TFormData, TName, TData> =
			| undefined
			| FieldValidateOrFn<TFormData, TName, TData>,
		TFOnDynamicAsync extends
			| undefined
			| FieldAsyncValidateOrFn<TFormData, TName, TData> =
			| undefined
			| FieldAsyncValidateOrFn<TFormData, TName, TData>,
	>(
		props: SolidFieldProps<
			TFormData,
			TName,
			TData,
			TFOnMount,
			TFOnChange,
			TFOnChangeAsync,
			TFOnBlur,
			TFOnBlurAsync,
			TFOnSubmit,
			TFOnSubmitAsync,
			TFOnDynamic,
			TFOnDynamicAsync
		>,
	) => JSX.Element;
	useStore: <TSelected = SolidFormState<TFormData>>(
		selector?: (state: SolidFormState<TFormData>) => TSelected,
	) => Accessor<TSelected>;
	Subscribe: <TSelected = SolidFormState<TFormData>>(props: {
		selector?: (state: SolidFormState<TFormData>) => TSelected;
		children: ((state: Accessor<TSelected>) => JSX.Element) | JSX.Element;
	}) => JSX.Element;
};

/**
 * Thin Solid 2.0 adapter over `@tanstack/form-core` and `@tanstack/solid-store`.
 * Avoids duplicating TanStack Form validation/dirty/submission state machines
 * while remaining compatible with Solid 2.0 until `@tanstack/solid-form` ships v2.
 */
export function createForm<
	TFormData,
	TOnMount extends undefined | FormValidateOrFn<TFormData> = undefined,
	TOnChange extends undefined | FormValidateOrFn<TFormData> = undefined,
	TOnChangeAsync extends
		| undefined
		| FormAsyncValidateOrFn<TFormData> = undefined,
	TOnBlur extends undefined | FormValidateOrFn<TFormData> = undefined,
	TOnBlurAsync extends undefined | FormAsyncValidateOrFn<TFormData> = undefined,
	TOnSubmit extends undefined | FormValidateOrFn<TFormData> = undefined,
	TOnSubmitAsync extends
		| undefined
		| FormAsyncValidateOrFn<TFormData> = undefined,
	TOnDynamic extends undefined | FormValidateOrFn<TFormData> = undefined,
	TOnDynamicAsync extends
		| undefined
		| FormAsyncValidateOrFn<TFormData> = undefined,
	TOnServer extends undefined | FormAsyncValidateOrFn<TFormData> = undefined,
	TSubmitMeta = never,
>(
	opts?: () => FormOptions<
		TFormData,
		TOnMount,
		TOnChange,
		TOnChangeAsync,
		TOnBlur,
		TOnBlurAsync,
		TOnSubmit,
		TOnSubmitAsync,
		TOnDynamic,
		TOnDynamicAsync,
		TOnServer,
		TSubmitMeta
	>,
): SolidFormApi<
	TFormData,
	TOnMount,
	TOnChange,
	TOnChangeAsync,
	TOnBlur,
	TOnBlurAsync,
	TOnSubmit,
	TOnSubmitAsync,
	TOnDynamic,
	TOnDynamicAsync,
	TOnServer,
	TSubmitMeta
> {
	let initialOptions:
		| FormOptions<
				TFormData,
				TOnMount,
				TOnChange,
				TOnChangeAsync,
				TOnBlur,
				TOnBlurAsync,
				TOnSubmit,
				TOnSubmitAsync,
				TOnDynamic,
				TOnDynamicAsync,
				TOnServer,
				TSubmitMeta
		  >
		| undefined;
	const resolvedOptions = opts
		? createMemo(
				() => {
					const next = opts();
					initialOptions = next;
					return next;
				},
				{ sync: true },
			)
		: null;
	const fallbackFormId = createUniqueId();
	const api = new FormApi({
		...initialOptions,
		formId: initialOptions?.formId ?? fallbackFormId,
	});

	const unmountForm = api.mount();
	onCleanup(() => {
		unmountForm();
	});

	if (resolvedOptions) {
		createEffect(
			() => resolvedOptions(),
			(nextOptions) => {
				api.update(nextOptions);
			},
			{ defer: true },
		);
	}

	const extendedApi = api as unknown as SolidFormApi<
		TFormData,
		TOnMount,
		TOnChange,
		TOnChangeAsync,
		TOnBlur,
		TOnBlurAsync,
		TOnSubmit,
		TOnSubmitAsync,
		TOnDynamic,
		TOnDynamicAsync,
		TOnServer,
		TSubmitMeta
	>;

	extendedApi.useStore = (selector) =>
		useSelector(
			api.store,
			selector as ((state: typeof api.state) => unknown) | undefined,
		) as Accessor<never>;

	extendedApi.Subscribe = (props) => {
		const selected = useSelector(
			api.store,
			props.selector as ((state: typeof api.state) => unknown) | undefined,
		);
		return functionalUpdate(
			props.children as
				| ((state: Accessor<unknown>) => JSX.Element)
				| JSX.Element,
			selected,
		);
	};

	extendedApi.Field = ((props: {
		name: string;
		validators?: unknown;
		children: (field: Accessor<AnyFieldApi>) => JSX.Element;
	}) => {
		const fieldApi = new FieldApi({
			form: api as unknown as AnyFormApi,
			name: props.name,
			validators: props.validators as never,
		});
		const unmount = fieldApi.mount();
		onCleanup(() => {
			unmount();
		});

		const fieldState = useSelector(fieldApi.store, (state) => state);
		const reactiveField = createMemo(
			() => {
				fieldState();
				return fieldApi as AnyFieldApi;
			},
			{ equals: false, sync: true },
		);

		return props.children(reactiveField);
	}) as typeof extendedApi.Field;

	return extendedApi;
}
