import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

/** Stand-in for pi's `codemode` tool on test hosts: `createCompactionHost` loads
 * core but none of pi's builtin extensions, so a tool that only reaches the
 * model through codemode would be uncallable. The shim runs the single
 * `tools.<name>({ ...json })` call named in `code` through the agent's nested
 * call pipeline (`ctx.executeTool`), which is what the real tool does. */
export function codemodeShim(): ExtensionFactory {
	return (pi) => {
		pi.registerTool({
			name: "codemode",
			label: "codemode",
			description: "Test stand-in for codemode: runs the one tools.<name>({ ...json }) call named in `code`.",
			exposure: "model-only",
			parameters: Type.Object({ code: Type.String() }),
			async execute(_id, params, _signal, _onUpdate, ctx) {
				const match = /tools\.([A-Za-z_$][\w$]*)\((\{[\s\S]*\})\)/.exec(params.code);
				if (!match) throw new Error("codemode shim: no tools.<name>({ ... }) call in the script");
				// The argument is JavaScript (unquoted keys), so it is evaluated as a literal, not parsed as JSON.
				const args = (0, eval)(`(${match[2]})`) as Record<string, unknown>;
				const outcome = await ctx.executeTool(match[1]!, args);
				const text = outcome.result.content
					.filter((part) => part.type === "text")
					.map((part) => (part as { text: string }).text)
					.join("\n");
				return { content: [{ type: "text", text }], details: {}, isError: outcome.isError };
			},
		});
	};
}
