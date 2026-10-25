import { SyncDomainError, SyncErrorCode } from "./errors";
import { type LocalApplyOp, LocalApplyOpKind } from "./protocol";

const kindOrder = [
	LocalApplyOpKind.Create,
	LocalApplyOpKind.Update,
	LocalApplyOpKind.Move,
	LocalApplyOpKind.Delete,
] as const;

/**
 * Creates, updates, moves, then deletes; within each, a parent comes before
 * what goes into it. Otherwise the given order stands, since every target index
 * counts on the changes listed before it.
 */
export function orderLocalOperations(
	ops: readonly LocalApplyOp[],
): LocalApplyOp[] {
	return kindOrder.flatMap((kind) =>
		orderParentsFirst(ops.filter((op) => op.kind === kind)),
	);
}

function orderParentsFirst(ops: readonly LocalApplyOp[]): LocalApplyOp[] {
	const byServerNodeId = new Map(ops.map((op) => [op.serverNodeId, op]));
	const byClientExternalId = new Map(
		ops.flatMap((op) =>
			op.clientExternalId ? [[op.clientExternalId, op] as const] : [],
		),
	);
	const ordered = new Set<LocalApplyOp>();
	for (const start of ops) {
		const chain: LocalApplyOp[] = [];
		let op: LocalApplyOp | undefined = start;
		while (op && !ordered.has(op)) {
			if (chain.includes(op)) {
				throw new SyncDomainError({
					code: SyncErrorCode.InvalidLocalPlan,
					message: `The plan puts a folder inside itself (${op.opId}).`,
				});
			}
			chain.push(op);
			op =
				(op.parentServerNodeId
					? byServerNodeId.get(op.parentServerNodeId)
					: undefined) ??
				(op.parentClientExternalId
					? byClientExternalId.get(op.parentClientExternalId)
					: undefined);
		}
		for (const next of chain.reverse()) {
			ordered.add(next);
		}
	}
	return [...ordered];
}
