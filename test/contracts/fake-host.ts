export type Handler = (...args: any[]) => unknown;
type CommandHandler = (args: string, ctx: any) => unknown | Promise<unknown>;

export interface StatusCall {
	slot: string;
	value: unknown;
}
export interface WidgetCall {
	key: string;
	value: unknown;
}
export interface SentMessage {
	message: { customType?: string; content?: unknown; display?: boolean; details?: unknown };
	opts?: unknown;
}

export interface FakeCtxOptions {
	cwd: string;
	ui?: boolean;
	sessionEntries?: unknown[];
	sessionDir?: string;
	sessionId?: string;
	projectionMessages?: unknown[];
	hasPendingMessages?: boolean;
	idle?: boolean;
}

export const CORE_GLOBAL_KEYS = [
	"__piPermissionModes",
	"__pmWorkingStats",
	"__piCcTui",
	"__ccTuiActive",
	"__piClaudeCodeCore",
	"__piClaudeCodeCoreCmd",
] as const;

export const LOOP_REGISTRY_KEY = Symbol.for("cc-core.loop.registry");

export function clearCoreGlobals(): void {
	const g = globalThis as Record<string, unknown>;
	for (const key of CORE_GLOBAL_KEYS) delete g[key];
	delete (globalThis as Record<symbol, unknown>)[LOOP_REGISTRY_KEY];
}

export function snapshotCoreGlobals(): Record<string, unknown> {
	const g = globalThis as Record<string, unknown>;
	const out: Record<string, unknown> = {};
	for (const key of CORE_GLOBAL_KEYS) if (key in g) out[key] = g[key];
	const loopRegistry = (globalThis as Record<symbol, unknown>)[LOOP_REGISTRY_KEY];
	if (loopRegistry !== undefined && typeof loopRegistry === "object") {
		const holder = loopRegistry as { jobs?: Map<string, unknown>; nextId?: unknown; lastTickAt?: unknown };
		out[LOOP_REGISTRY_KEY.description!] = {
			jobs: new Map([...(holder.jobs ?? new Map())].map(([id, job]) => [id, { ...(job as object) }])),
			nextId: holder.nextId,
			lastTickAt: holder.lastTickAt,
		};
	}
	return out;
}

export function restoreCoreGlobals(snapshot: Record<string, unknown>): void {
	clearCoreGlobals();
	const g = globalThis as Record<string, unknown>;
	for (const [key, value] of Object.entries(snapshot)) {
		if (key === LOOP_REGISTRY_KEY.description!) (g as Record<symbol, unknown>)[LOOP_REGISTRY_KEY] = value;
		else g[key] = value;
	}
}

export function snapshotEnv(extra: string[] = []): Record<string, string | undefined> {
	const keys = new Set([
		...extra,
		"PERMISSION_MODES_INHERITED_MODE",
		"PI_SUBAGENT_PARENT_SESSION",
	]);
	const out: Record<string, string | undefined> = {};
	for (const key of keys) out[key] = process.env[key];
	return out;
}

export function restoreEnv(snapshot: Record<string, string | undefined>): void {
	for (const [key, value] of Object.entries(snapshot)) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
}

export class FakeHost {
	readonly handlers = new Map<string, Handler[]>();
	readonly commands = new Map<string, CommandHandler>();
	readonly commandDefs = new Map<string, { handler: CommandHandler; getArgumentCompletions?: (prefix: string) => unknown }>();
	readonly shortcuts = new Map<string, Handler>();
	readonly tools = new Map<string, { name: string; parameters?: unknown; execute: (...args: any[]) => Promise<unknown> }>();
	readonly flags: Record<string, boolean | string | undefined> = {};
	readonly statusCalls: StatusCall[] = [];
	readonly widgetCalls: WidgetCall[] = [];
	readonly workingMessageCalls: Array<unknown[]> = [];
	readonly appendEntries: Array<{ type: string; data: unknown }> = [];
	readonly usageRecords: unknown[] = [];
	readonly sentMessages: SentMessage[] = [];
	readonly userMessages: Array<{ text: string; opts?: unknown }> = [];
	readonly activeToolsCalls: string[][] = [];
	readonly notifications: string[] = [];
	readonly toolInfos: Array<{ name: string; sourceInfo?: unknown }> = [];
	private thinkingLevel = "off";

	makeCtx(opts: FakeCtxOptions): Record<string, unknown> {
		const host = this;
		const ui = opts.ui
			? {
					select: async () => "Block",
					custom: async () => null,
					notify: (msg: string) => host.notifications.push(msg),
					editor: async () => undefined,
					setStatus: (slot: string, value: unknown) => host.statusCalls.push({ slot, value }),
					setWidget: (key: string, value: unknown) => host.widgetCalls.push({ key, value }),
					setFooter: () => {},
					setWorkingIndicator: () => {},
					setWorkingMessage: (...args: unknown[]) => host.workingMessageCalls.push(args),
					onTerminalInput: () => () => {},
					theme: {
						fg: (_role: string, text: string) => text,
						bold: (t: string) => t,
						inverse: (t: string) => t,
						strikethrough: (t: string) => t,
					},
				}
			: {};
		return {
			cwd: opts.cwd,
			hasUI: !!opts.ui,
			ui,
			model: undefined,
			modelRegistry: host.piObject().modelRegistry,
			getContextUsage: () => undefined,
			isIdle: () => opts.idle ?? false,
			hasPendingMessages: () => opts.hasPendingMessages ?? false,
			isProjectTrusted: () => true,
			sessionManager: {
				getBranch: () => opts.sessionEntries ?? [],
				getEntries: () => opts.sessionEntries ?? [],
				getGitBranch: () => "",
				getSessionDir: () => opts.sessionDir ?? "",
				getSessionId: () => opts.sessionId ?? "",
				buildSessionProjection: () => ({ messages: opts.projectionMessages ?? [] }),
			},
		};
	}

	piObject(): Record<string, unknown> {
		const host = this;
		return {
			on(event: string, handler: Handler) {
				const list = host.handlers.get(event) ?? [];
				list.push(handler);
				host.handlers.set(event, list);
			},
			registerCommand(name: string, def: { handler: CommandHandler; getArgumentCompletions?: (prefix: string) => unknown }) {
				host.commands.set(name, def.handler);
				host.commandDefs.set(name, def);
			},
			registerShortcut(key: string, def: { handler: Handler }) {
				host.shortcuts.set(key, def.handler);
			},
			registerTool(def: { name: string; parameters?: unknown; execute: (...args: any[]) => Promise<unknown> }) {
				host.tools.set(def.name, def);
			},
			registerFlag(name: string, def: { default?: unknown }) {
				if (def?.default !== undefined) host.flags[name] = def.default as boolean | string;
				else if (!(name in host.flags)) host.flags[name] = undefined;
			},
			getFlag(name: string) {
				return host.flags[name];
			},
			registerMessageRenderer() {},
			registerEntryRenderer() {},
			registerMarkdownTransformer() {},
			appendUsage(record: unknown): void {
				host.usageRecords.push(record);
			},
			appendEntry(type: string, data: unknown) {
				host.appendEntries.push({ type, data });
			},
			sendMessage(message: unknown, opts?: unknown) {
				host.sentMessages.push({ message: message as SentMessage["message"], opts });
			},
			sendUserMessage(text: string, opts?: unknown) {
				host.userMessages.push({ text, opts });
			},
			// pi's default: every registered tool is active when no allowlist narrows the set,
			// except codemode-exposed ones, which pi keeps out of the declared set.
			getActiveTools: () => [
				"read", "edit", "write", "bash", "grep", "find",
				...[...host.tools.values()].filter((tool) => (tool as { exposure?: string }).exposure !== "codemode").map((tool) => tool.name),
			],
			getAllTools: () => {
				// Same-name registration wins, mirroring pi's definitionRegistry override semantics.
				const registered = new Map(
					[...host.tools.values()].map((tool) => [
						tool.name,
						{
							name: tool.name,
							parameters: tool.parameters,
							sourceInfo: { source: "extension", scope: "user" },
						},
					]),
				);
				return [
					...host.toolInfos.filter((info) => !registered.has(info.name)),
					...registered.values(),
				];
			},
			setActiveTools(names: string[]) {
				host.activeToolsCalls.push(names);
			},
			getThinkingLevel: () => host.thinkingLevel,
			setThinkingLevel(level: unknown) {
				host.thinkingLevel = level as never;
			},
			modelRegistry: { find: () => undefined },
			async setModel() {
				return true;
			},
			setSessionName() {},
			getSessionName: () => undefined,
			setLabel() {},
			async exec() {
				return { exitCode: 0, code: 0, killed: false, stdout: "", stderr: "" };
			},
			getCommands: () => [],
			registerProvider() {},
			unregisterProvider() {},
		};
	}

	/** Cross-version adapter: factories see different ExtensionAPI types. */
	asPi(): never {
		return this.piObject() as never;
	}

	async fire(event: string, payload: unknown, ctx: Record<string, unknown>): Promise<unknown> {
		let last: unknown;
		for (const handler of this.handlers.get(event) ?? []) {
			const result = await handler(payload, ctx);
			if (result !== undefined) last = result;
		}
		return last;
	}

	statusSlotsSet(): Set<string> {
		return new Set(this.statusCalls.map((c) => c.slot));
	}

	cleanupStatusSlots(): Set<string> {
		return new Set(this.statusCalls.filter((c) => c.value === undefined).map((c) => c.slot));
	}
}

export function usageAssistantEntry(input = 1200, output = 300): unknown {
	return {
		type: "message",
		id: "e-assistant",
		message: {
			role: "assistant",
			content: [{ type: "text", text: "ok" }],
			usage: {
				input,
				output,
				cacheRead: 0,
				cacheWrite: 0,
				cost: { total: 0.012 },
			},
		},
	};
}
