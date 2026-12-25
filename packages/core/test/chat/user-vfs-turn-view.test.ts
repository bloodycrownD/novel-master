import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Result } from "../../src/api/common/errors/result.js";
import { MessageBodyText } from "../../src/internal/domain/component/message/message-body-text-formatter.js";
import { UserVfsTurnViewBuilder, USER_VFS_TURN_ACK_TEXT } from "../../src/internal/domain/component/chat/vfs-turn/user-vfs-turn-view.builder.js";
import type { NovelMasterChatMessage } from "../../src/api/model/message/message.js";

/** 测试夹具：VFS action XML 的落库包裹（与生产 wrapActions 同形；生产面已撤，仅测试构造用）。 */
const wrapActions = (actionsXml: string): string => `<system-message>\n${actionsXml.trim()}\n</system-message>`;

function msg(id: string, seq: number, role: NovelMasterChatMessage["role"], blocks: NovelMasterChatMessage["content"]["blocks"]): NovelMasterChatMessage {
    return {
        id,
        sessionId: "s1",
        seq,
        role,
        content: { blocks },
        provider: null,
        createdAtMs: seq,
        hidden: false,
    };
}

/**
 * 产品契约（annotate-user-ops-unify / vfs-user-ops）：落库与解析真源为
 * `<action name="…">{json}</action>`；旧 `<user-vfs-action kind=…>` 夹具已过时，不再作为解析输入。
 */
const DELETE_ACTION_XML = '<action name="delete">\n{"path":"/a.md"}\n</action>';
const BURST_ACTIONS_XML = '<action name="delete">\n{"path":"/a.md"}\n</action>\n' + '<action name="edit">\n{"path":"/b.md","oldString":"x","newString":"y"}\n</action>';

describe("parseAllUserVfsActionsFromText", () => {
    it("解析 burst 合并的多条 action", () => {
        const actions = UserVfsTurnViewBuilder.parseActions(BURST_ACTIONS_XML);
        assert.equal(actions.length, 2);
        assert.equal(actions[0]?.kind, "delete");
        assert.equal(actions[1]?.method, "edit");
        assert.equal(actions[1]?.hunks.length, 1);
    });
});

describe("matchUserVfsTurnAt", () => {
    it("UA 两段可匹配（LLM 路径）", () => {
        const messages: NovelMasterChatMessage[] = [
            msg("u1", 1, "user", [{ type: "text", text: wrapActions(DELETE_ACTION_XML) }]),
            msg("a1", 2, "assistant", [{ type: "text", text: USER_VFS_TURN_ACK_TEXT }]),
        ];
        const turn = UserVfsTurnViewBuilder.matchAt(messages, 0);
        assert.ok(turn != null);
        const view = UserVfsTurnViewBuilder.buildView(turn);
        assert.equal(view.id, "u1");
        assert.equal(view.bridgeText, USER_VFS_TURN_ACK_TEXT);
        assert.equal(view.actions.length, 1);
        assert.equal(view.actions[0]?.name, "delete");
    });

    it("hidden UA 对：At 返回 null", () => {
        const hiddenMessages: NovelMasterChatMessage[] = [
            msg("u1", 1, "user", [{ type: "text", text: wrapActions(DELETE_ACTION_XML) }]),
            msg("a1", 2, "assistant", [{ type: "text", text: USER_VFS_TURN_ACK_TEXT }]),
        ];
        hiddenMessages[0] = { ...hiddenMessages[0]!, hidden: true };
        hiddenMessages[1] = { ...hiddenMessages[1]!, hidden: true };
        assert.equal(UserVfsTurnViewBuilder.matchAt(hiddenMessages, 0), null);
    });

    it("仅 ack hidden 时 At 返回 null", () => {
        const messages: NovelMasterChatMessage[] = [
            msg("u1", 1, "user", [{ type: "text", text: wrapActions(DELETE_ACTION_XML) }]),
            msg("a1", 2, "assistant", [{ type: "text", text: USER_VFS_TURN_ACK_TEXT }]),
        ];
        messages[1] = { ...messages[1]!, hidden: true };
        assert.equal(UserVfsTurnViewBuilder.matchAt(messages, 0), null);
    });

    it("旧 U-A-U-A 四段不匹配", () => {
        const messages: NovelMasterChatMessage[] = [
            msg("u1", 1, "user", [{ type: "text", text: DELETE_ACTION_XML }]),
            msg("a1", 2, "assistant", [{ type: "tool_use", id: "tu1", name: "fs", input: { action: "ls" } }]),
            msg("u2", 3, "user", [{ type: "tool_result", toolUseId: "tu1", tool: "fs", result: Result.ok("ok") }]),
            msg("a2", 4, "assistant", [{ type: "text", text: "【done】" }]),
        ];
        assert.equal(UserVfsTurnViewBuilder.matchAt(messages, 0), null);
    });
});

describe("MessageBodyText.formatForCliPreview", () => {
    it("同一消息多条 tool_result 合并为一个 tool 段", () => {
        const segments = MessageBodyText.formatForCliPreview(
            msg("u2", 3, "user", [
                { type: "tool_result", toolUseId: "tu1", tool: "fs", result: Result.ok("ok") },
                { type: "tool_result", toolUseId: "tu2", tool: "fs", result: Result.ok("ok") },
            ]),
        );
        assert.equal(segments.filter((s) => s.role === "tool").length, 1);
        assert.equal(segments[0]?.body, "ok\n\nok");
    });

    it("assistant 的 tool_use 与正文拆成独立段", () => {
        const segments = MessageBodyText.formatForCliPreview(
            msg("a1", 20, "assistant", [
                { type: "text", text: "已完成删除。" },
                { type: "tool_use", id: "call_1", name: "fs", input: { action: "ls", path: "/" } },
            ]),
        );
        assert.equal(segments.length, 2);
        assert.equal(segments[0]?.role, "assistant");
        assert.equal(segments[0]?.body, "已完成删除。");
        assert.equal(segments[1]?.role, "tool_call");
        assert.match(segments[1]?.body ?? "", /\[tool_use name=fs/);
    });

    it("剥离 text 块中泄漏的闭合思考标签", () => {
        const closeTag = "</" + "redacted_thinking" + ">";
        const segments = MessageBodyText.formatForCliPreview(msg("a2", 21, "assistant", [{ type: "text", text: `回复正文${closeTag}` }]));
        assert.equal(segments[0]?.body, "回复正文");
    });
});
