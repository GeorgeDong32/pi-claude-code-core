
import { randomUUID } from "node:crypto";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	readdirSync,
	statSync,
	readFileSync,
	unlinkSync,
} from "node:fs";
import { join } from "node:path";
import { writeJsonAtomic } from "../../lib/settings.ts";
import { coreAgentDir } from "../../lib/agent-dir.ts";
import { resolveParentSessionId } from "../../lib/subagent.ts";

export const PERMISSION_FORWARDING_POLL_INTERVAL_MS = 250;
export const PERMISSION_FORWARDING_TIMEOUT_MS = 600_000;

export type ForwardedDecision =
	| "allow"
	| "allow_always_local"
	| "allow_always_global"
	| "block";

export interface ForwardedPermissionRequest {
	id: string;
	challenge: string;
	createdAt: string;
	requesterSessionId: string;
	targetSessionId: string;
	requesterAgentName?: string;
	tool: string;
	label: string;
	category: string;
	cwd: string;
	input: Record<string, unknown>;
	message: string;
}

export interface ForwardedPermissionResponse {
	id: string;
	challenge: string;
	approved: boolean;
	decision: ForwardedDecision;
	responderSessionId: string;
	respondedAt: string;
	denialReason?: string;
}

let agentDirOverrideForTests: string | undefined;

export function setAgentDirForTests(dir: string | undefined): void {
	agentDirOverrideForTests = dir;
}

export function defaultAgentDir(): string {
	return agentDirOverrideForTests ?? coreAgentDir();
}

export function forwardingSessionDir(
	agentDir: string,
	sessionId: string,
): string {
	return join(
		agentDir,
		"sessions",
		"permission-modes-forwarding",
		"sessions",
		encodeURIComponent(sessionId),
	);
}

function requestsDir(agentDir: string, sessionId: string): string {
	return join(forwardingSessionDir(agentDir, sessionId), "requests");
}

function responsesDir(agentDir: string, sessionId: string): string {
	return join(forwardingSessionDir(agentDir, sessionId), "responses");
}

function ensureDir(dir: string): void {
	mkdirSync(dir, { recursive: true });
	try {
		chmodSync(dir, 0o700);
	} catch {
	}
}

function atomicWriteJson(filePath: string, data: unknown): void {
	writeJsonAtomic(filePath, data, { mode: 0o600 });
}

function readJsonFile<T>(filePath: string): T | null {
	try {
		const raw = readFileSync(filePath, "utf8");
		return JSON.parse(raw) as T;
	} catch {
		return null;
	}
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
	if (!signal) return new Promise((resolve) => setTimeout(resolve, ms));
	if (signal.aborted) return Promise.resolve();
	return new Promise((resolve) => {
		const onAbort = () => {
			clearTimeout(timer);
			resolve();
		};
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		signal.addEventListener("abort", onAbort, { once: true });
	});
}

const DECISIONS: ReadonlySet<string> = new Set([
	"allow",
	"allow_always_local",
	"allow_always_global",
	"block",
]);

export function isValidForwardedResponse(
	resp: ForwardedPermissionResponse | null | undefined,
	expected: {
		id: string;
		challenge: string;
		targetSessionId: string;
	},
): resp is ForwardedPermissionResponse {
	if (!resp) return false;
	if (resp.id !== expected.id) return false;
	if (typeof resp.challenge !== "string" || resp.challenge.length < 16)
		return false;
	if (resp.challenge !== expected.challenge) return false;
	if (!DECISIONS.has(resp.decision)) return false;
	if (resp.responderSessionId !== expected.targetSessionId) return false;
	const allowDecisions =
		resp.decision === "allow" ||
		resp.decision === "allow_always_local" ||
		resp.decision === "allow_always_global";
	if (allowDecisions && resp.approved !== true) return false;
	if (resp.decision === "block" && resp.approved !== false) return false;
	return true;
}

export interface WriteForwardedRequestInput {
	agentDir?: string;
	targetSessionId: string;
	requesterSessionId?: string;
	requesterAgentName?: string;
	tool: string;
	label: string;
	category: string;
	cwd: string;
	input: Record<string, unknown>;
	message?: string;
}

export async function writeForwardedRequest(
	input: WriteForwardedRequestInput,
): Promise<{ id: string; challenge: string }> {
	const agentDir = input.agentDir ?? defaultAgentDir();
	const id = randomUUID();
	const challenge = randomUUID();
	const message =
		input.message ?? `Allow ${input.tool}? ${input.label}`;
	const req: ForwardedPermissionRequest = {
		id,
		challenge,
		createdAt: new Date().toISOString(),
		requesterSessionId: input.requesterSessionId ?? "",
		targetSessionId: input.targetSessionId,
		...(input.requesterAgentName
			? { requesterAgentName: input.requesterAgentName }
			: {}),
		tool: input.tool,
		label: input.label,
		category: input.category,
		cwd: input.cwd,
		input: input.input,
		message,
	};
	const dir = requestsDir(agentDir, input.targetSessionId);
	ensureDir(dir);
	ensureDir(responsesDir(agentDir, input.targetSessionId));
	atomicWriteJson(join(dir, `${id}.json`), req);
	return { id, challenge };
}

export async function pollForwardedResponse(
	agentDir: string,
	targetSessionId: string,
	id: string,
	opts: {
		challenge: string;
		timeoutMs?: number;
		pollIntervalMs?: number;
		// The agent's abort signal: a cancelled turn stops waiting for the parent.
		signal?: AbortSignal;
	},
): Promise<ForwardedPermissionResponse | null> {
	const timeoutMs = opts.timeoutMs ?? PERMISSION_FORWARDING_TIMEOUT_MS;
	const pollIntervalMs =
		opts.pollIntervalMs ?? PERMISSION_FORWARDING_POLL_INTERVAL_MS;
	const path = join(responsesDir(agentDir, targetSessionId), `${id}.json`);
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline && !opts.signal?.aborted) {
		if (opts.signal?.aborted) break;
		if (existsSync(path)) {
			const resp = readJsonFile<ForwardedPermissionResponse>(path);
			if (
				isValidForwardedResponse(resp, {
					id,
					challenge: opts.challenge,
					targetSessionId,
				})
			) {
				try {
					unlinkSync(path);
				} catch {
				}
				return resp;
			}
			try {
				unlinkSync(path);
			} catch {
			}
		}
		await sleep(pollIntervalMs, opts.signal);
	}
	if (opts.signal?.aborted) {
		// The turn is gone: drop the request so the parent never prompts for it.
		try {
			unlinkSync(join(requestsDir(agentDir, targetSessionId), `${id}.json`));
		} catch {
		}
	}
	return null;
}

export async function listPendingRequests(
	agentDir: string,
	sessionId: string,
): Promise<ForwardedPermissionRequest[]> {
	const dir = requestsDir(agentDir, sessionId);
	if (!existsSync(dir)) return [];
	const out: ForwardedPermissionRequest[] = [];
	for (const name of readdirSync(dir)) {
		if (!name.endsWith(".json")) continue;
		const req = readJsonFile<ForwardedPermissionRequest>(join(dir, name));
		if (!req || req.targetSessionId !== sessionId) continue;
		if (typeof req.challenge !== "string" || !req.challenge) continue;
		out.push(req);
	}
	out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
	return out;
}

export async function writeForwardedResponse(
	agentDir: string,
	targetSessionId: string,
	response: ForwardedPermissionResponse,
): Promise<void> {
	const respDir = responsesDir(agentDir, targetSessionId);
	ensureDir(respDir);
	atomicWriteJson(join(respDir, `${response.id}.json`), response);
	const reqPath = join(
		requestsDir(agentDir, targetSessionId),
		`${response.id}.json`,
	);
	try {
		unlinkSync(reqPath);
	} catch {
	}
}

export interface ForwardingPollerOptions {
	agentDir: string;
	getSessionId: () => string | undefined;
	hasUI: boolean;
	isChild: boolean;
	onRequest: (request: ForwardedPermissionRequest) => Promise<void>;
	pollIntervalMs?: number;
	claimedIds?: Set<string>;
}

export interface ForwardingPoller {
	start(): void;
	stop(): void;
	readonly scanCount: number;
}

export function createForwardingPoller(
	opts: ForwardingPollerOptions,
): ForwardingPoller {
	let timer: ReturnType<typeof setInterval> | undefined;
	let processing = false;
	let lastDirStat: { mtimeMs: number; hadPending: boolean } | undefined;
	let scans = 0;
	const claimed = opts.claimedIds ?? new Set<string>();
	const pollIntervalMs =
		opts.pollIntervalMs ?? PERMISSION_FORWARDING_POLL_INTERVAL_MS;

	async function tick(): Promise<void> {
		if (processing) return;
		const sessionId = opts.getSessionId()?.trim();
		if (!sessionId) return;
		processing = true;
		try {
			const dir = requestsDir(opts.agentDir, sessionId);
			if (lastDirStat && !lastDirStat.hadPending) {
				try {
					if (statSync(dir).mtimeMs === lastDirStat.mtimeMs) return;
				} catch {
					if (lastDirStat.mtimeMs < 0) return;
					lastDirStat = undefined;
				}
			}
			scans++;
			const pending = await listPendingRequests(opts.agentDir, sessionId);
			for (const req of pending) {
				if (claimed.has(req.id)) continue;
				claimed.add(req.id);
				try {
					await opts.onRequest(req);
				} catch {
					claimed.delete(req.id);
					throw new Error("forwarding onRequest failed");
				}
			}
			try {
				lastDirStat = {
					mtimeMs: statSync(dir).mtimeMs,
					hadPending: pending.length > 0,
				};
			} catch {
				lastDirStat = { mtimeMs: -1, hadPending: false };
			}
		} catch {
		} finally {
			processing = false;
		}
	}

	const poller: ForwardingPoller = {
		get scanCount() {
			return scans;
		},
		start() {
			if (opts.isChild || !opts.hasUI) return;
			if (timer) return;
			timer = setInterval(() => {
				void tick();
			}, pollIntervalMs);
			if (typeof timer === "object" && "unref" in timer) {
				(timer as NodeJS.Timeout).unref();
			}
		},
		stop() {
			if (timer) {
				clearInterval(timer);
				timer = undefined;
			}
		},
	};
	return poller;
}
