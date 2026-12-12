/**
 * Names the values a hook callback re-runs for without reading them: a key whose change
 * restarts an effect, or a version counter that invalidates a memo over a mutable store.
 *
 * The dependency rules follow React Compiler, which drops a bare `void value` as dead code
 * and then reports the dependency as unnecessary. Passing the value here is a read the rules
 * keep, so the dependency list stays exact and the callback still runs when the value changes.
 */
export function rerunOn(..._triggers: unknown[]): void {}
