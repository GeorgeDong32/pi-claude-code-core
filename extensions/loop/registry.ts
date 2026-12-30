import type { LoopJob } from "./types.ts";

export interface LoopRegistryState {
	jobs: Map<string, LoopJob>;
	nextId: number;
	lastTickAt: number | null;
}

const REGISTRY_KEY = Symbol.for("cc-core.loop.registry");

export const LOOP_REGISTRY_KEY = REGISTRY_KEY;

export function loopRegistry(): LoopRegistryState {
	const g = globalThis as Record<symbol, unknown>;
	const existing = g[REGISTRY_KEY];
	if (existing && typeof existing === "object") return existing as LoopRegistryState;
	const fresh: LoopRegistryState = { jobs: new Map(), nextId: 1, lastTickAt: null };
	g[REGISTRY_KEY] = fresh;
	return fresh;
}

export function resetLoopRegistryForTests(): void {
	const g = globalThis as Record<symbol, unknown>;
	delete g[REGISTRY_KEY];
}
