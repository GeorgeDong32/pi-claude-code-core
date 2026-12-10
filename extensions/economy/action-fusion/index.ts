import {
	VERSION,
	withFileMutationQueue,
	type BashToolOptions,
	createEditToolDefinition,
	type EditToolDetails,
	type EditToolOptions,
	type ExtensionAPI,
	type ExtensionContext,
	type ExtensionFactory,
} from "@earendil-works/pi-coding-agent";
import type { AgentToolResult } from "@earendil-works/pi-agent-core";
import { assessEconomyModule, probePiCompat } from "../../../lib/pi-compat.ts";
import { coreBus } from "../../bus.ts";
import { setFooterLine } from "../../ui/footer-lines.ts";
import { withFusedFileQueue } from "./file-queue.ts";
import { withThenRunBadge, withThenRunStatus, type ThenRunArgs } from "./renderers.ts";
import { resolveToolPath } from "./tool-path.ts";
import {
	createThenRunSchema,
	executeMutationThenRun,
	type FileQueueFn,
	type ThenRunInput,
} from "./then-run.ts";
import { Type } from "typebox";

const EDIT_THEN_RUN_DESCRIPTION =
	"Command to run next on this file after the edit succeeds — e.g. run, build, install, or check it; timeout in seconds (default 600). Short verification commands only — long-running or server-like commands belong in a background bash call. Skipped if the edit fails; a non-zero exit is reported but keeps the edit.";

export interface ActionFusionOptions {
	readonly version?: string;
	readonly bashOptions?: BashToolOptions;
	readonly editOptions?: EditToolOptions;
}

function memoizeByCwd<T>(create: (cwd: string) => T): (cwd: string) => T {
	const cache = new Map<string, T>();
	return (cwd) => {
		const cached = cache.get(cwd);
		if (cached) return cached;
		const created = create(cwd);
		cache.set(cwd, created);
		return created;
	};
}

export function createActionFusionExtension(options: ActionFusionOptions = {}): ExtensionFactory {
	return (pi: ExtensionAPI) => {
		const compat = probePiCompat({
			version: options.version ?? VERSION,
			toolFactories: {
				edit: createEditToolDefinition,
			},
			mutationQueue: withFileMutationQueue,
		});
		const assessment = assessEconomyModule(compat, "action-fusion");
		if (!assessment.enabled) {
			console.warn(assessment.warning);
			pi.on("session_start", () => {
				setFooterLine("action-fusion", assessment.footerLine);
			});
			return;
		}
		// pi's builtin edit already wraps its own body in the official
		// withFileMutationQueue for the same path — using it as the outer layer
		// too deadlocks on re-entry, so the outer serialization is the ported
		// fused queue.
		void compat.mutationQueue;
		const queue: FileQueueFn = withFusedFileQueue;

		const baseEdit = memoizeByCwd((cwd: string) => createEditToolDefinition(cwd, options.editOptions));
		let fusedCount = 0;

		const editTemplate = baseEdit(process.cwd());

		const editParameters = Type.Object({
			...editTemplate.parameters.properties,
			then_run: createThenRunSchema(EDIT_THEN_RUN_DESCRIPTION),
		});

		const selfCheck = () => {
			try {
				const edit = pi
					.getAllTools()
					.find((tool) => tool.name === "edit") as { parameters?: { properties?: Record<string, unknown> } } | undefined;
				if (edit && !("then_run" in (edit.parameters?.properties ?? {}))) {
					console.warn("[action-fusion] edit schema is missing then_run after registration — host override semantics may have changed");
				}
			} catch {
			}
		};

		const noteFused = () => {
			fusedCount += 1;
			coreBus().publish({ fusion: { fusedCount } });
		};

		const runFused = async <D>(args: {
			toolCallId: string;
			absolutePath: string;
			thenRun: ThenRunInput | undefined;
			signal: AbortSignal | undefined;
			ctx: ExtensionContext;
			mutate: () => Promise<AgentToolResult<D>>;
		}): Promise<AgentToolResult<D>> => {
			const result = await executeMutationThenRun<D>({
				toolCallId: args.toolCallId,
				absolutePath: args.absolutePath,
				thenRun: args.thenRun,
				bashOptions: options.bashOptions,
				signal: args.signal,
				ctx: args.ctx,
				queue,
				mutate: args.mutate,
			});
			if (args.thenRun && (result.details as { thenRun?: string } | undefined)?.thenRun === "succeeded") {
				noteFused();
			}
			return result;
		};

		pi.registerTool<typeof editParameters, EditToolDetails | undefined>({
			...editTemplate,
			parameters: editParameters,
			async execute(toolCallId, input, signal, onUpdate, ctx) {
				const { then_run, ...editInput } = input as typeof input & { then_run?: ThenRunInput };
				return runFused({
					toolCallId,
					absolutePath: resolveToolPath(ctx.cwd, input.path),
					thenRun: then_run,
					signal,
					ctx,
					mutate: () => baseEdit(ctx.cwd).execute(toolCallId, editInput, signal, onUpdate, ctx),
				});
			},
			renderCall: (args, theme, context) => withThenRunBadge(baseEdit(context.cwd).renderCall!(args, theme, context), args as ThenRunArgs, theme),
			renderResult: (result, resultOptions, theme, context) => withThenRunStatus(baseEdit(context.cwd).renderResult!(result, resultOptions, theme, context), result, theme, { args: context.args as ThenRunArgs | undefined, isPartial: resultOptions.isPartial || context.isPartial }),
		});

		selfCheck();
	};
}

export default createActionFusionExtension;
