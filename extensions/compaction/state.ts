
import type {
	CompactionSeamInfo,
} from "../../lib/compaction-seam.ts";
import type { ReconcileResult } from "./apply.ts";
import { evaluate, initialState, type PolicyEvent, type PolicySettings } from "./policy.ts";
import type { CompactionSettings } from "./settings.ts";
import type { CompactionOutcomeMetric } from "./metrics.ts";
import type { CommitReason, ControllerState, CycleOutcome, DiscardReason, PrecomputedSnapshot } from "./types.ts";

/** What the runtime reports when a cycle ends; the controller writes it as an
 * `event: "outcome"` row of the single compaction metrics log. */
export type CompactionOutcomeFields = Omit<CompactionOutcomeMetric, "event" | "v" | "at" | "proposalId">;
export type LedgerSelfCheckDetail = Pick<CompactionOutcomeFields, "missing" | "missingTotal" | "ledgerChars" | "ledger" | "degradationLevel" | "failures" | "attempts" | "summaryModel" | "summaryModelFallback" | "softAccepted">;

export interface SessionRuntimeDeps {
	settings: CompactionSettings;
	emitTelemetry: (data: CompactionOutcomeFields) => void;
	notifyBefore: (info: CompactionSeamInfo) => void;
	notifyAfter: (info: CompactionSeamInfo) => void;
}

export interface LedgerMeta {
	tierADegraded: number;
	directivesCollapsed: number;
	directivesPointerOnly: number;
	openOverflow: number;
	ledgerChars: number;
}


export const OVERRIDE_DEGRADE_AFTER = 2;

export class SessionRuntime {
	state: ControllerState = initialState();
	snapshot: PrecomputedSnapshot | null = null;
	computeMs: number | undefined;
	summaryModelFallback = false;
	summaryModel: string | undefined;
	softFailures: string[] | undefined;
	conflictEditTotal = 0;
	overrideTotal = 0;

	private readonly deps: SessionRuntimeDeps;
	/** Per-boundary ratios derived from a commit-window plan; cleared when the plan falls back. */
	policyOverride: PolicySettings | undefined;
	/** Context tokens when the current snapshot became ready: the window grows from here. */
	windowAnchor: number | undefined;

	constructor(deps: SessionRuntimeDeps) {
		this.deps = deps;
	}

	private policySettings(): PolicySettings {
		if (this.policyOverride) return this.policyOverride;
		const s = this.deps.settings;
		return {
			precomputeRatio: s.precomputeRatio,
			applyRatio: s.applyRatio,
			refusedCooldownTurns: s.refusedCooldownTurns,
			degradeAfterRefusals: s.degradeAfterRefusals,
			minPrecomputeGapTurns: s.minPrecomputeGapTurns,
		};
	}

	onBoundary(event: Extract<PolicyEvent, { type: "boundary" }>) {
		const decision = evaluate(this.state, event, this.policySettings());
		this.state = decision.state;
		return decision;
	}

	onPropose(event: Extract<PolicyEvent, { type: "propose" }>) {
		const decision = evaluate(this.state, event, this.policySettings());
		this.state = decision.state;
		return decision;
	}

	summaryModelOf(model: unknown): string | undefined {
		const record = model as { provider?: unknown; id?: unknown } | undefined;
		if (!record || typeof record.id !== "string") return undefined;
		return typeof record.provider === "string" ? `${record.provider}/${record.id}` : record.id;
	}

	/** Moves an idle controller (or, on an explicit request, a refused one) to
	 * computing for an on-demand launch; true when computing. */
	onComputeStart(onDemand = false): boolean {
		const launchable = this.state.phase === "idle" || (onDemand && this.state.phase === "refused");
		if (!launchable) return this.state.phase === "computing";
		const decision = evaluate(this.state, { type: "compute-start", onDemand }, this.policySettings());
		this.state = decision.state;
		return this.state.phase === "computing";
	}

	onComputeSucceeded(snapshot: PrecomputedSnapshot, meta: { computeMs?: number; summaryModelFallback?: boolean; summaryModel?: string; softFailures?: string[]; readyAtTokens?: number } = {}) {
		if (snapshot.generation !== this.state.generation) return;
		const decision = evaluate(this.state, { type: "compute-ok" }, this.policySettings());
		this.state = decision.state;
		if (this.state.phase === "ready") {
			this.snapshot = snapshot;
			this.computeMs = meta.computeMs;
			this.summaryModelFallback = meta.summaryModelFallback ?? false;
			this.summaryModel = meta.summaryModel;
			this.softFailures = meta.softFailures;
			this.windowAnchor = meta.readyAtTokens;
		}
	}

	onComputeFailed(reason: string, detail: LedgerSelfCheckDetail = {}, P: number | null = null) {
		const decision = evaluate(this.state, { type: "compute-failed", retryExhausted: true, P }, this.policySettings());
		this.state = decision.state;
		this.emit({
			outcome: "refused",
			reason,
			origin: "precompute",
			validated: false,
			...detail,
		});
	}

	onDiscarded(reason: DiscardReason, meta: Partial<CompactionOutcomeFields> = {}) {
		const decision = evaluate(this.state, { type: "discard", reason }, this.policySettings());
		this.state = decision.state;
		this.snapshot = null;
		this.windowAnchor = undefined;
		this.emit({ outcome: "discarded", reason, origin: "precompute", validated: true, ...meta });
	}

	onProposed(info: { midRun: boolean; summaryChars: number; tokensBefore?: number }) {
		this.deps.notifyBefore({
			origin: "boundary-draft",
			midRun: info.midRun,
			summaryChars: info.summaryChars,
			tokensBefore: info.tokensBefore,
		});
	}

	onReconciled(
		result: ReconcileResult,
		info: { midRun: boolean; summaryChars: number; tokensBefore?: number; estPostTokens?: number; applyMs?: number; waitedMs?: number; tokensAfter?: number; cutClass?: string; commitReason?: CommitReason },
	) {
		if (this.state.phase !== "proposed") return;
		if (result.status === "committed") {
			const decision = evaluate(this.state, { type: "reconcile-committed" }, this.policySettings());
			this.state = decision.state;
			this.snapshot = null;
		this.windowAnchor = undefined;
			this.deps.notifyAfter({
				origin: "boundary-draft",
				entryId: result.entryId,
				midRun: info.midRun,
				summaryChars: info.summaryChars,
				tokensBefore: info.tokensBefore,
			});
			if ((result.conflictEdits ?? 0) > 0) this.noteConflictEdits(result.conflictEdits!);
			this.emit({
				outcome: "applied",
				origin: "precompute",
				validated: true,
				summaryChars: info.summaryChars,
				tokensBefore: info.tokensBefore,
				tokensAfter: info.tokensAfter,
				estPostTokens: info.estPostTokens,
				applyMs: info.applyMs,
				waitedMs: info.waitedMs,
				cutClass: info.cutClass,
				commitReason: info.commitReason,
				computeMs: this.computeMs,
				summaryModel: this.summaryModel,
				summaryModelFallback: this.summaryModelFallback || undefined,
				...(this.softFailures !== undefined ? { failures: this.softFailures, softAccepted: true } : {}),
				conflictEdit: result.conflictEdits,
			});
			this.computeMs = undefined;
			this.summaryModelFallback = false;
			this.summaryModel = undefined;
			this.softFailures = undefined;
			return;
		}
		const decision = evaluate(this.state, { type: "reconcile-lost", reason: result.lostReason ?? "dropped" }, this.policySettings());
		this.state = decision.state;
		this.snapshot = null;
		this.windowAnchor = undefined;
		this.emit({
			outcome: "discarded",
			reason: result.lostReason ?? "dropped",
			origin: "precompute",
			validated: true,
			summaryChars: info.summaryChars,
			computeMs: this.computeMs,
			waitedMs: info.waitedMs,
		});
		this.computeMs = undefined;
		this.summaryModelFallback = false;
		this.summaryModel = undefined;
	}

	noteConflictEdits(count: number): void {
		this.conflictEditTotal += count;
		this.state = { ...this.state, conflictEdits: this.conflictEditTotal };
		if (this.conflictEditTotal >= this.deps.settings.conflictEditDegradeAfter) this.degrade();
	}

	degrade(): void {
		this.state = { ...this.state, degraded: true };
	}

	get degraded(): boolean {
		return this.state.degraded;
	}

	onSessionReset(): void {
		const decision = evaluate(this.state, { type: "session-reset" }, this.policySettings());
		this.state = decision.state;
		this.snapshot = null;
		this.windowAnchor = undefined;
		this.computeMs = undefined;
		this.summaryModelFallback = false;
		this.summaryModel = undefined;
		this.conflictEditTotal = 0;
		this.overrideTotal = 0;
	}

	onServed(): void {
		this.state = evaluate(this.state, { type: "served" }, this.policySettings()).state;
		this.snapshot = null;
		this.windowAnchor = undefined;
		this.emit({ outcome: "served", origin: "native-backfill", validated: true });
	}

	onInfeasible(neededTn?: number): void {
		this.emit({ outcome: "infeasible", reason: neededTn !== undefined ? `pol-09:needTn=${Math.round(neededTn)}` : "pol-09", origin: "precompute", validated: false });
	}

	onApplyError(): void {
		this.emit({ outcome: "discarded", reason: "apply-error", origin: "precompute", validated: true });
	}

	onFellthrough(why: string, detail: LedgerSelfCheckDetail = {}): void {
		this.emit({ outcome: "fellthrough", reason: why, origin: "precompute", validated: true, ...detail });
	}

	onOverridden(info: { summaryChars: number; estPostTokens?: number }): void {
		if (this.state.phase !== "proposed") return;
		this.emit({
			outcome: "discarded",
			reason: "overridden",
			origin: "precompute",
			validated: true,
			summaryChars: info.summaryChars,
			...(info.estPostTokens !== undefined ? { estPostTokens: info.estPostTokens } : {}),
		});
		this.overrideTotal += 1;
		if (this.overrideTotal >= OVERRIDE_DEGRADE_AFTER) this.degrade();
		this.state = { ...this.state, phase: "ready", proposalId: undefined };
	}

	private emit(data: CompactionOutcomeFields): void {
		try {
			this.deps.emitTelemetry(data);
		} catch {
		}
	}
}
