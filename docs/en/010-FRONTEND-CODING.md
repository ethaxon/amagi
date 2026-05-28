# 010-FRONTEND-CODING

## 1. Document Purpose

This document defines the implementation discipline for amagi frontend React code. Its goal is to avoid overdesign introduced in the name of “cleanliness”, especially single-use custom hooks, stacked controller wrappers, redundant state synchronization, and casually spreading `useEffect`.

Its relationship to `009-REPOSITORY-AND-DELIVERY.md` is:

- `009` defines which core logic should be moved down into domain services or pure modules and kept out of React.
- This document defines how the local logic that must remain inside React should stay readable, testable, and maintainable.

---

## 2. Default Decision Order

When implementing React UI, choose solutions in this order by default:

1. Pure functions and derived computation.
2. Component-local state and local event handlers.
3. Lift state to the nearest shared parent, or use an existing domain service / store.
4. Extract a custom hook only when multiple distinct components need the same React binding logic.
5. Use `useEffect` only when synchronizing with an external system.

If a solution adds large amounts of parameters, return objects, type glue, and cross-file navigation without creating real reuse or clearer boundaries, it should be treated as overdesign.

---

## 3. Minimize Hook Count

Do not split single-use local state into multiple custom hooks just to make the code look “clean”.

Prefer to keep these inside the component:

- `useForm` used only by the current route-private component.
- Save error, loading, reset, and draft state used only by the current form area.
- Button disabled rules, local validation, and submit actions visible only in the current component.

Only extract a hook when at least one of the following is true:

- The same React binding logic must be reused by multiple distinct components.
- The extraction removes obvious duplication instead of merely moving code elsewhere.
- The hook has a clear and stable input/output boundary rather than a frequently changing bag of parameters and return fields.

Warning signs:

- The hook file is imported by only one component.
- Most of the hook API merely repackages local state and callbacks back to the component.
- Understanding one form area requires jumping between the route, a controller hook, and a view component.

---

## 4. Separate UI Logic from Business Logic

Core business rules, algorithms, and request normalization logic should stay pure whenever possible and should not depend on React APIs.

Prefer to keep these outside React:

- Domain rules.
- Pure data transformations.
- Request normalization and response cleanup.
- Policy decisions unrelated to React lifecycle.

Prefer to keep these inside the component:

- Local form interaction.
- Draft/reset/error control dedicated to the current view.
- UI state whose lifecycle is intentionally tied to the current component.

This does not mean every “controller” must be extracted. If a local control flow exists only for the current component, keeping it in the component is usually easier to understand than moving it into a controller hook.

---

## 5. Eliminate Redundant State Synchronization

Prefer React’s one-way data flow and derived computation. Do not forward and mirror state through stacked hooks.

Recommended order:

- If a value can be read directly from props / store / domain service, do not copy it into local state.
- If it can be derived, do not store it separately.
- If multiple components need to share it, prefer lifting it to the nearest parent or using an existing domain service / store.
- Copy external values into component state only when there is a deliberate local draft boundary.

Practical form rule:

- When there is no cross-form coordination, a form area may own its own `useForm`, save error, and reset logic.
- When there are cross-form constraints, page-level shared read models, or cross-area consistency semantics, keep only the minimal coordination layer in the route or page orchestrator.

---

## 6. Single-Render Safety

Component render and event handling should stay as close to pure-function style as possible. Avoid hiding hard-to-trace state coupling inside custom hooks or closures.

Requirements:

- Do not rely on implicit mutable module-level state.
- Do not bury critical flow inside unnamed or hard-to-name closure chains.
- Do not use extra hooks merely to hide a local data flow that is actually used only once.

If extracting logic requires lots of type glue, callback plumbing, and return-object packaging, the extraction is usually not worth it.

---

## 7. Use `useEffect` Conservatively

`useEffect` is a synchronization tool for external systems, not the default data-flow coordinator.

Appropriate `useEffect` cases:

- Subscription and unsubscription.
- Browser APIs, timers, and event listeners.
- Necessary imperative bridges.
- Explicit cases where an external value changes and a local draft boundary must be maintained.

Cases that should not default to `useEffect`:

- Pure derived computation.
- Chaining local component data flow.
- Mirroring props/state without a deliberate draft boundary.
- Creating extra layering only to make the code look “architected”.

Be aware:

- `useEffect` often adds repeated work and debugging cost.
- For anything beyond purely client-only behavior, `useEffect` can increase SSR and long-term maintenance risk.

---

## 8. Use Named Inline Functions for Necessary `useEffect`

When `useEffect` is required, prefer named inline functions:

```ts
useEffect(function syncDraftFromSavedSettings() {
	// ...
	return function unsubscribeSavedSettings() {
		// ...
	};
}, [deps]);
```

Rules:

- The function name should explain the effect’s responsibility at a glance.
- If the effect is hard to name, that usually means it is carrying too many responsibilities and its boundary should be reduced first.
- Cleanup functions should also be explicitly named whenever possible.

---

## 9. Review Checklist

When reviewing React code, check these first:

- Did the change introduce a custom hook used in only one place?
- Did it split a local form controller into too many files and return-object layers?
- Did it move rules that could be pure into React hooks?
- Did it use `useEffect` to mirror data that could be derived directly?
- Did it make the route own both page orchestration and multiple local form controllers even though those controllers have no real cross-area constraints?

If any of these are true, prefer collapsing the abstraction instead of adding more layers.

[English](010-FRONTEND-CODING.md) | [中文](../zh/010-FRONTEND-CODING.md)