/**
 * T-UI1：messages 列表 IPC DTO 的 tool_result 字段由核心实时算出，
 * redacted_thinking 透传占位块（不再被 toDto 丢掉）。
 *
 * @module test/messages-tool-result-dto
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { AppError, Result } from "@novel-master/core/common";
import { NovelMasterChatMessage, type ContentBlock, type ToolResultBlock } from "@novel-master/core/model/message";
import { ToolResultViews } from "@novel-master/core/model/chat/presentation/tool-result-view";
import { Messages } from "../src/main/ipc/handlers/messages.js";
import { Projects } from "../src/main/ipc/handlers/projects.js";
import { Sessions } from "../src/main/ipc/handlers/sessions.js";
import { DesktopRuntimeSingleton } from "../src/main/runtime/desktop-runtime-singleton.js";
import type { ContentBlockDto } from "../shared/ipc-types.js";
import { setupDesktopDbTestEnv, teardownDesktopDbTestEnv } from "./desktop-db-test-env.js";

describe("messages 列表 DTO 的 tool_result 与 redacted_thinking（T-UI1）", () => {
    let tempDir: string;
    let projectId: string;
    let sessionId: string;

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-desktop-tool-result-dto-"));
        const project = await Projects.create({ name: "tool-result-dto" });
        assert.equal(project.ok, true);
        if (!project.ok) return;
        projectId = project.data.id;
        const session = await Sessions.create({ projectId, title: "tool-result-dto" });
        assert.equal(session.ok, true);
        if (!session.ok) return;
        sessionId = session.data.id;
    });

    after(async () => {
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("DTO 的 ok/summary/text 与核心实时算出的值一致，redacted_thinking 透传占位块", async () => {
        const built = await DesktopRuntimeSingleton.get();
        if (!built.ok) throw built.error;
        const rt = built.value;
        const readValue = { content: "第一行", returnedLines: 1, totalLines: 1 };
        const taskValue = { text: "子会话完成", subagentSessionId: "sub-1" };
        const stoppedValue = { text: "子代理被中断前的末条文本", subagentSessionId: "s1", stopped: true, failureReason: "用户停止" };
        const assistantBlocks: ContentBlock[] = [
            { type: "redacted_thinking", protocol: "anthropic", data: "密文" },
            { type: "tool_use", id: "tu-read", name: "read", input: { path: "/a.md" } },
            { type: "tool_use", id: "tu-task", name: "task", input: { description: "调查" } },
            { type: "tool_use", id: "tu-fail", name: "read", input: { path: "/missing.md" } },
            { type: "tool_use", id: "tu-cancel", name: "read", input: { path: "/missing.md" } },
            { type: "tool_use", id: "tu-stop", name: "task", input: { description: "调查" } },
        ];
        const toolResults: ToolResultBlock[] = [
            { type: "tool_result", toolUseId: "tu-read", tool: "read", result: { ok: true, value: readValue } },
            { type: "tool_result", toolUseId: "tu-task", tool: "task", result: { ok: true, value: taskValue } },
            {
                type: "tool_result",
                toolUseId: "tu-fail",
                tool: "read",
                result: Result.err(new AppError("TOOL_FAILED", { toolName: "read", cause: new AppError("VFS_NOT_FOUND", { path: "/missing.md", detail: "文件不存在" }), detail: "Tool failed: read" })),
            },
            { type: "tool_result", toolUseId: "tu-cancel", tool: "read", result: Result.err(new AppError("TOOL_CANCELLED", { toolName: "read" })) },
            { type: "tool_result", toolUseId: "tu-stop", tool: "task", result: { ok: true, value: stoppedValue } },
        ];
        const assistant = await rt.messages.append(sessionId, NovelMasterChatMessage.builder().role("assistant").content(assistantBlocks).build());
        assert.equal(assistant.ok, true);
        if (!assistant.ok) return;
        const resultMessage = await rt.messages.append(sessionId, NovelMasterChatMessage.builder().role("user").content(toolResults).build());
        assert.equal(resultMessage.ok, true);
        if (!resultMessage.ok) return;

        const listed = await Messages.list({ sessionId });
        assert.equal(listed.ok, true);
        if (!listed.ok) return;
        const assistantDto = listed.data.find((message) => message.id === assistant.value.id);
        const resultDto = listed.data.find((message) => message.id === resultMessage.value.id);
        assert.ok(assistantDto != null && resultDto != null);
        const redacted = assistantDto.contentBlocks.find((block) => block.type === "redacted_thinking");
        assert.deepEqual(redacted, { type: "redacted_thinking" });

        const tools = resultDto.contentBlocks.filter(
            (block): block is Extract<ContentBlockDto, { type: "tool_result" }> => block.type === "tool_result",
        );
        assert.equal(tools.length, 5);
        const dtoById = new Map(tools.map((tool) => [tool.toolUseId, tool]));
        for (const block of toolResults) {
            const view = ToolResultViews.from(block);
            const dto = dtoById.get(block.toolUseId);
            assert.ok(dto != null);
            assert.equal(dto.ok, view.ok);
            assert.equal(dto.tool, block.tool);
            assert.equal(dto.text, view.text);
            assert.equal(dto.summary, view.summary);
        }
        const readDto = dtoById.get("tu-read");
        assert.equal(readDto?.ok, true);
        assert.equal(readDto?.summary, "1 lines");
        assert.ok(readDto?.text.includes("第一行") ?? false);
        const taskDto = dtoById.get("tu-task");
        assert.equal(taskDto?.subagentSessionId, "sub-1");
        assert.equal(taskDto?.summary, undefined);
        const failDto = dtoById.get("tu-fail");
        assert.equal(failDto?.ok, false);
        assert.equal(failDto?.summary, "[NOT_FOUND] Path not found: /missing.md");
        assert.equal(failDto?.text, "Error: [NOT_FOUND] Path not found: /missing.md");
        assert.equal(failDto?.summary, failDto?.text.slice("Error:".length).trim());
        assert.equal(failDto?.subagentSessionId, undefined);
        assert.equal(failDto?.skillRef, undefined);
        const cancelDto = dtoById.get("tu-cancel");
        assert.equal(cancelDto?.ok, false);
        assert.equal(cancelDto?.summary, undefined);
        assert.equal(cancelDto?.text, "工具调用已取消");
        const stopDto = dtoById.get("tu-stop");
        assert.equal(stopDto?.ok, false);
        assert.equal(stopDto?.summary, "用户停止");
        assert.equal(stopDto?.subagentSessionId, "s1");
        assert.equal(stopDto?.skillRef, undefined);
    });

    it("skill 成功结果：DTO 从 ToolResultViews.from 带出 skillRef（域/项目/名）", async () => {
        const built = await DesktopRuntimeSingleton.get();
        if (!built.ok) throw built.error;
        const rt = built.value;
        const assistant = await rt.messages.append(sessionId, NovelMasterChatMessage.builder().role("assistant").content([
            { type: "tool_use", id: "tu-skill", name: "skill", input: { name: "demo" } },
        ]).build());
        assert.equal(assistant.ok, true);
        if (!assistant.ok) return;
        const resultMessage = await rt.messages.append(sessionId, NovelMasterChatMessage.builder().role("user").content([
            {
                type: "tool_result",
                toolUseId: "tu-skill",
                tool: "skill",
                result: { ok: true, value: { action: "load", domain: "project", projectId: "p1", name: "demo", path: "SKILL.md", content: "技能正文", version: 1, truncated: false } },
            },
        ]).build());
        assert.equal(resultMessage.ok, true);
        if (!resultMessage.ok) return;

        const listed = await Messages.list({ sessionId });
        assert.equal(listed.ok, true);
        if (!listed.ok) return;
        const resultDto = listed.data.find((message) => message.id === resultMessage.value.id);
        assert.ok(resultDto != null);
        const skillDto = resultDto.contentBlocks.find(
            (block): block is Extract<ContentBlockDto, { type: "tool_result" }> => block.type === "tool_result" && block.toolUseId === "tu-skill",
        );
        assert.ok(skillDto != null);
        assert.equal(skillDto.ok, true);
        assert.equal(skillDto.summary, "project:demo");
        assert.deepEqual(skillDto.skillRef, { domain: "project", projectId: "p1", name: "demo" });
    });
});
