/**
 * Validates agent tool allow/deny policy against registered tool names.
 *
 * @module domain/component/agent/validate-agent-tool-policy
 */

import { FILE_TOOL_NAMES, FileToolNames, LEGACY_FILE_TOOL_HINTS } from "@/internal/domain/model/tool/file-tool-names.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { AgentToolPolicy } from "@/api/model/agent/agent-definition.js";

/** 本模块唯一的失败载荷。 */
type AgentToolPolicyError = AppError<"AGENT_INVALID_TOOL_POLICY">;

export const AgentToolPolicyValidator = {
    /**
   * Ensures tool policy is well-formed and references only registered tools.
   *
   * @returns Result.err `AGENT_INVALID_TOOL_POLICY` on mutual exclusion or unknown names.
   */
    /** nm-style: keep-public — agent 定义写入门禁的公共校验入口，测试直接锁错误码。 */
    validate(tools: AgentToolPolicy | undefined, registryNames: ReadonlySet<string>): Result<void, AgentToolPolicyError> {
        if (tools == null) {
            return Result.ok(undefined);
        }
        const allow: unknown = tools.allow;
        const deny: unknown = tools.deny;
        if (allow != null && deny != null) {
            return Result.err(new AppError("AGENT_INVALID_TOOL_POLICY", { detail: "tools.allow and tools.deny cannot both be set" }));
        }
        for (const [listLabel, names] of [
            ["tools.allow", allow],
            ["tools.deny", deny],
        ] as const) {
            if (names == null) {
                continue;
            }
            if (!Array.isArray(names)) {
                return Result.err(new AppError("AGENT_INVALID_TOOL_POLICY", { detail: `${listLabel} must be an array of tool names` }));
            }
            for (const raw of names) {
                if (typeof raw !== "string") {
                    return Result.err(new AppError("AGENT_INVALID_TOOL_POLICY", { detail: `${listLabel} must contain only strings` }));
                }
                const name = FileToolNames.normalizeAgentToolPolicyName(raw);
                if (registryNames.has(name)) {
                    continue;
                }
                const hint = LEGACY_FILE_TOOL_HINTS[name];
                const v2List = FILE_TOOL_NAMES.join(", ");
                const suffix = hint != null ? ` Legacy tool "${raw}" was removed; use ${hint} instead. V2 tools: ${v2List}.` : ` Known V2 tools: ${v2List}.`;
                return Result.err(new AppError("AGENT_INVALID_TOOL_POLICY", { detail: `${listLabel} references unknown tool: ${raw}.${suffix}` }));
            }
        }
        return Result.ok(undefined);
    },
} as const;
