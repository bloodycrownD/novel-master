/**
 * 工具结果块从 result.value 取跳转信息（T-TR6）。
 *
 * 子会话编号在 `task` 的原始输出 `subagentSessionId` 里；技能跳转域/名在 `skill`
 * 的原始输出 `domain` / `name` 里。经 codec 落库往返后仍在 `result.value` 上。
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AppError } from "../../src/api/common/errors/app-error.js";
import { Result } from "../../src/api/common/errors/result.js";
import type { MessageContent, ToolResultBlock } from "../../src/api/model/message/content-block.js";
import { ToolResultViews } from "../../src/api/model/chat/presentation/tool-result-view.js";
import { MessageContentCodec } from "../../src/internal/domain/component/message/message-content.codec.js";
import { ToolResultFormatter } from "../../src/internal/domain/component/tool/tool-result.formatter.js";

/** 宽读线上 Result 形态：parse 回来后 result 是普通对象而不是带方法的 Result 实例。 */
interface ResultWireView {
    readonly ok: boolean;
    readonly value?: Record<string, unknown>;
    readonly error?: { readonly message?: string };
}

function roundTrip(block: ToolResultBlock): ToolResultBlock {
    const content: MessageContent = { blocks: [block] };
    const parsed = MessageContentCodec.parse(MessageContentCodec.stringify(content));
    assert.ok(parsed.ok);
    return parsed.value.blocks[0] as ToolResultBlock;
}

describe("tool_result 跳转信息从 result.value 取（T-TR6）", () => {
    it("task 成功：子会话编号在 result.value.subagentSessionId，落库往返后仍可取到", () => {
        const block: ToolResultBlock = {
            type: "tool_result",
            toolUseId: "tu_task_1",
            tool: "task",
            result: Result.ok({ text: "子代理已完成", subagentSessionId: "sess-child-001" }),
        };
        const loaded = roundTrip(block);
        assert.equal(loaded.result.ok, true);
        const value = (loaded.result as ResultWireView).value;
        assert.equal(value?.subagentSessionId, "sess-child-001");
        assert.equal(value?.text, "子代理已完成");
        // task 没有界面短话，界面用完整 JSON 文本。
        assert.equal(ToolResultFormatter.summarize(loaded), undefined);
        // 给模型看的 JSON 里保留 subagentSessionId（不再剥成 meta）。
        const forLlm = ToolResultFormatter.forLlm(loaded);
        assert.equal(JSON.parse(forLlm).subagentSessionId, "sess-child-001");
    });

    it("task 被停止：stopped/failureReason/subagentSessionId 留在 result.value，result.ok 仍为 true", () => {
        const block: ToolResultBlock = {
            type: "tool_result",
            toolUseId: "tu_task_stop",
            tool: "task",
            result: Result.ok({
                text: "子代理被中断前的末条文本",
                subagentSessionId: "sess-child-stop",
                stopped: true,
                failureReason: "用户停止",
            }),
        };
        const loaded = roundTrip(block);
        assert.equal(loaded.result.ok, true);
        const value = (loaded.result as ResultWireView).value;
        assert.equal(value?.subagentSessionId, "sess-child-stop");
        assert.equal(value?.stopped, true);
        assert.equal(value?.failureReason, "用户停止");
    });

    it("skill load 成功：跳转用域与名在 result.value.domain / result.value.name", () => {
        const block: ToolResultBlock = {
            type: "tool_result",
            toolUseId: "tu_skill_1",
            tool: "skill",
            result: Result.ok({
                action: "load",
                domain: "project",
                name: "demo",
                path: "SKILL.md",
                content: "技能正文",
                version: 3,
                truncated: false,
            }),
        };
        const loaded = roundTrip(block);
        const value = (loaded.result as ResultWireView).value;
        assert.equal(value?.domain, "project");
        assert.equal(value?.name, "demo");
        assert.equal(ToolResultFormatter.summarize(loaded), "project:demo");
        assert.match(ToolResultFormatter.forLlm(loaded), /1\|技能正文/);
    });

    it("失败结果：result.ok 为 false，错误在 result.error", () => {
        const block: ToolResultBlock = {
            type: "tool_result",
            toolUseId: "tu_fail",
            tool: "task",
            result: Result.err(new AppError("TOOL_FAILED", { toolName: "task", detail: "任务工具失败" })),
        };
        const loaded = roundTrip(block);
        assert.equal(loaded.result.ok, false);
        assert.match(ToolResultFormatter.forLlm(loaded), /^Error: /);
    });
});

describe("ToolResultViews.from(block).skillRef（T-TR6）", () => {
    it("skill 成功（项目域）：skillRef 带域、名与 projectId", () => {
        const block: ToolResultBlock = {
            type: "tool_result",
            toolUseId: "tu_skill_ref",
            tool: "skill",
            result: Result.ok({ action: "load", domain: "project", name: "demo", projectId: "proj-1", path: "SKILL.md", content: "技能正文", version: 3, truncated: false }),
        };
        const view = ToolResultViews.from(roundTrip(block));
        assert.equal(view.ok, true);
        assert.deepEqual(view.skillRef, { domain: "project", projectId: "proj-1", name: "demo" });
    });

    it("global 域不带 projectId；失败结果与非法 action 不带 skillRef", () => {
        const globalBlock: ToolResultBlock = {
            type: "tool_result",
            toolUseId: "tu_skill_global",
            tool: "skill",
            result: Result.ok({ action: "load", domain: "global", name: "demo", projectId: "proj-1", path: "SKILL.md", content: "技能正文", version: 3, truncated: false }),
        };
        assert.deepEqual(ToolResultViews.from(roundTrip(globalBlock)).skillRef, { domain: "global", name: "demo" });
        const failed: ToolResultBlock = {
            type: "tool_result",
            toolUseId: "tu_skill_fail",
            tool: "skill",
            result: Result.err(new AppError("TOOL_FAILED", { toolName: "skill", detail: "Tool failed: skill" })),
        };
        assert.equal(ToolResultViews.from(roundTrip(failed)).skillRef, undefined);
        const listAction: ToolResultBlock = {
            type: "tool_result",
            toolUseId: "tu_skill_list",
            tool: "skill",
            result: Result.ok({ action: "list", domain: "project", name: "demo", projectId: "proj-1" }),
        };
        assert.equal(ToolResultViews.from(roundTrip(listAction)).skillRef, undefined);
    });
});
