import Trash2 from "@lucide/solid/icons/trash";
import { isEqual } from "es-toolkit/predicate";
import { createMemo, createSignal, For, Show } from "solid-js";
import type {
	AppCoreCreateSyncProfileRuleInput,
	AppCoreUpdateSyncProfileRuleInput,
	SyncProfileDetailView,
	SyncProfileRuleView,
} from "../../../api-client";
import { SyncRuleAction, SyncRuleMatcherType } from "../../../api-client";
import { ConfirmDialog } from "../../../components/ui/dialog";
import { useI18n } from "../../../i18n";
import {
	matcherLabels,
	matcherOrder,
	ruleActionLabels,
	ruleActionOrder,
} from "./sync-labels";

const matcherExamples: Partial<Record<SyncRuleMatcherType, string>> = {
	[SyncRuleMatcherType.FolderPath]: "Development/Rust",
	[SyncRuleMatcherType.LibraryKind]: "normal",
};

interface RuleDraft {
	ruleOrder: number;
	action: SyncRuleAction;
	matcherType: SyncRuleMatcherType;
	matcherValue: string;
}

export function ProfileRules(props: {
	profile: SyncProfileDetailView;
	busy: boolean;
	onAdd: (input: AppCoreCreateSyncProfileRuleInput) => Promise<boolean>;
	onSave: (ruleId: string, input: AppCoreUpdateSyncProfileRuleInput) => void;
	onDelete: (ruleId: string) => void;
}) {
	const { t } = useI18n();
	const [deleting, setDeleting] = createSignal<SyncProfileRuleView | null>(
		null,
	);
	const orderedRules = createMemo(() =>
		[...props.profile.rules].sort(
			(left, right) => left.ruleOrder - right.ruleOrder,
		),
	);
	const nextOrder = createMemo(() =>
		Math.max(100, ...props.profile.rules.map((rule) => rule.ruleOrder + 100)),
	);
	const [newRule, setNewRule] = createSignal<RuleDraft>(() => ({
		ruleOrder: nextOrder(),
		action: SyncRuleAction.Include,
		matcherType: SyncRuleMatcherType.FolderPath,
		matcherValue: "",
	}));

	return (
		<>
			<div
				aria-hidden="true"
				class="rule-grid muted hidden px-2 pb-1 text-xs @min-[40rem]/profile:grid"
			>
				<span>{t("sync.order")}</span>
				<span>{t("common.action")}</span>
				<span>{t("sync.matchBy")}</span>
				<span>{t("sync.value")}</span>
			</div>
			<ol>
				<For
					each={orderedRules()}
					fallback={<li class="muted py-2">{t("sync.noRulesYetSoEvery")}</li>}
					keyed={(rule) => rule.id}
				>
					{(rule) => (
						<RuleRow
							busy={props.busy}
							onDelete={() => setDeleting({ ...rule() })}
							onSave={(input) => props.onSave(rule().id, input)}
							rule={rule()}
						/>
					)}
				</For>
			</ol>
			<form
				aria-label={t("sync.addRule")}
				class="rule-grid mt-3 rounded-field bg-surface-subtle p-2"
				onSubmit={async (event) => {
					event.preventDefault();
					const draft = newRule();
					const matcherValue = draft.matcherValue.trim();
					if (matcherValue) {
						await props.onAdd({ ...draft, matcherValue, options: {} });
					}
				}}
			>
				<RuleFields
					draft={newRule()}
					name={t("sync.newRule")}
					onChange={setNewRule}
				/>
				<button
					class="rule-actions btn btn-sm justify-self-start"
					data-wide=""
					disabled={props.busy || newRule().matcherValue.trim() === ""}
					type="submit"
				>
					{t("sync.addRule")}
				</button>
			</form>
			<ConfirmDialog
				confirmLabel={t("sync.deleteRule")}
				destructive
				onCancel={() => setDeleting(null)}
				onConfirm={() => {
					const rule = deleting();
					setDeleting(null);
					if (rule) {
						props.onDelete(rule.id);
					}
				}}
				open={deleting() !== null}
				title={t("sync.deleteThisRule")}
			>
				<Show when={deleting()}>
					{(rule) => (
						<>
							{t("sync.actionMatcherValue", {
								action: t(ruleActionLabels[rule().action]),
								matcher: t(matcherLabels[rule().matcherType]).toLowerCase(),
								value: rule().matcherValue,
							})}
						</>
					)}
				</Show>
			</ConfirmDialog>
		</>
	);
}

function RuleRow(props: {
	rule: SyncProfileRuleView;
	busy: boolean;
	onSave: (input: AppCoreUpdateSyncProfileRuleInput) => void;
	onDelete: () => void;
}) {
	const { t } = useI18n();
	// Keyed by value so saving one rule keeps unsaved edits in the others.
	const saved = createMemo<RuleDraft>(
		() => ({
			ruleOrder: props.rule.ruleOrder,
			action: props.rule.action,
			matcherType: props.rule.matcherType,
			matcherValue: props.rule.matcherValue,
		}),
		{ equals: isEqual },
	);
	const [draft, setDraft] = createSignal(() => saved());
	const dirty = createMemo(() => !isEqual(draft(), saved()));
	const name = () => t("sync.ruleOrder", { order: props.rule.ruleOrder });

	return (
		<li class="py-2 @min-[40rem]/profile:py-1">
			<form
				class="rule-grid @min-[40rem]/profile:px-2"
				onSubmit={(event) => {
					event.preventDefault();
					props.onSave({ ...draft(), options: { ...props.rule.options } });
				}}
			>
				<RuleFields draft={draft()} name={name()} onChange={setDraft} />
				<span
					class="rule-actions flex items-center gap-1"
					data-wide={dirty() ? "" : undefined}
				>
					<Show
						fallback={
							<button
								aria-label={t("sync.deleteName", { name: name() })}
								class="btn btn-ghost btn-square btn-sm"
								disabled={props.busy}
								onClick={() => props.onDelete()}
								title={t("sync.deleteRule")}
								type="button"
							>
								<Trash2 aria-hidden="true" class="size-4" />
							</button>
						}
						when={dirty()}
					>
						<button
							class="btn btn-tint btn-sm"
							disabled={props.busy || draft().matcherValue.trim() === ""}
							type="submit"
						>
							{t("sync.save")}
						</button>
						<button
							class="btn btn-ghost btn-sm"
							onClick={() => setDraft(saved())}
							type="button"
						>
							{t("common.discard")}
						</button>
					</Show>
				</span>
			</form>
		</li>
	);
}

function RuleFields(props: {
	draft: RuleDraft;
	name: string;
	onChange: (update: (current: RuleDraft) => RuleDraft) => void;
}) {
	const { t } = useI18n();
	return (
		<>
			<input
				aria-label={t("sync.orderOfName", { name: props.name })}
				class="input input-sm w-full tabular-nums"
				onInput={(event) => {
					const ruleOrder = Number(event.currentTarget.value) || 0;
					props.onChange((current) => ({ ...current, ruleOrder }));
				}}
				type="number"
				value={String(props.draft.ruleOrder)}
			/>
			<select
				aria-label={t("sync.actionOfName", { name: props.name })}
				class="select select-sm w-full"
				onChange={(event) => {
					const action = event.currentTarget.value as SyncRuleAction;
					props.onChange((current) => ({ ...current, action }));
				}}
				value={props.draft.action}
			>
				<For each={ruleActionOrder}>
					{(value) => (
						<option value={value}>{t(ruleActionLabels[value])}</option>
					)}
				</For>
			</select>
			<select
				aria-label={t("sync.matcherOfName", { name: props.name })}
				class="select select-sm w-full"
				onChange={(event) => {
					const matcherType = event.currentTarget.value as SyncRuleMatcherType;
					props.onChange((current) => ({ ...current, matcherType }));
				}}
				value={props.draft.matcherType}
			>
				<For each={matcherOrder}>
					{(value) => <option value={value}>{t(matcherLabels[value])}</option>}
				</For>
			</select>
			<input
				aria-label={t("sync.valueOfName", { name: props.name })}
				autocomplete="off"
				class="rule-value input input-sm w-full font-mono text-[0.8125rem]"
				onInput={(event) => {
					const matcherValue = event.currentTarget.value;
					props.onChange((current) => ({ ...current, matcherValue }));
				}}
				placeholder={matcherExamples[props.draft.matcherType]}
				spellcheck="false"
				type="text"
				value={props.draft.matcherValue}
			/>
		</>
	);
}
