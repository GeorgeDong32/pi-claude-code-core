/** A model response carrying what pi needs to record usage outside the
 * transcript: the AssistantMessage shape, structural so lib stays free of
 * extension types. */
export interface UsageBearingMessage {
	provider?: string;
	model?: string;
	usage?: {
		input?: number;
		output?: number;
		cacheRead?: number;
		cacheWrite?: number;
		totalTokens?: number;
		cost?: { total?: number };
	};
}

export type UsageRecorder = (message: UsageBearingMessage) => void;

interface UsageSink {
	appendUsage(kind: string, provider: string, model: string, usage: UsageBearingMessage["usage"], note?: string): unknown;
}

function sinkOf(ctx: { sessionManager?: unknown }): UsageSink | null {
	const manager = ctx.sessionManager as Partial<UsageSink> | undefined;
	return typeof manager?.appendUsage === "function" ? (manager as UsageSink) : null;
}

/** Record a response pi's transcript will not carry (a classifier, summarizer or
 * auditor call) so the footer, /session and the per-model breakdown count it.
 * No-op on hosts without `sessionManager.appendUsage` (pi < 1.8). */
export function appendSessionUsage(
	ctx: { sessionManager?: unknown },
	kind: string,
	message: UsageBearingMessage,
	note?: string,
): boolean {
	const sink = sinkOf(ctx);
	if (!sink || !message.usage) return false;
	sink.appendUsage(kind, message.provider ?? "", message.model ?? "", message.usage, note);
	return true;
}

/** A registry whose `complete` calls are reported to `onResponse` before the
 * response is handed back; everything else is forwarded unchanged. */
export function withUsageRecording<T extends object>(registry: T, onResponse: UsageRecorder): T {
	return new Proxy(registry, {
		get(target, prop, receiver) {
			if (prop !== "complete") return Reflect.get(target, prop, receiver);
			return async (...args: unknown[]) => {
				const response = (await (target as { complete: (...a: unknown[]) => Promise<unknown> }).complete(...args)) as UsageBearingMessage;
				onResponse(response);
				return response;
			};
		},
	});
}
