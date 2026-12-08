import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  MessageBodyText  } from "../../src/internal/domain/component/chat/content/message-body-text.js";
import {  UserVfsTurns, USER_VFS_TURN_ACK_TEXT  } from "../../src/internal/domain/component/chat/vfs-turn/user-vfs-turn-view.js";
import {  userVfsTurnStorage  } from "../../src/internal/domain/component/chat/vfs-turn/user-vfs-turn-constants.js";
import type { ChatMessageData } from "@/api/model/chat/message.js";

function msg(
    id: string,
    seq: number,
    role: ChatMessageData["role"],
    blocks: ChatMessageData["content"]["blocks"],
    raw?: Record<string, unknown>,
): ChatMessageData {
    return {
        id,
        sessionId: "s1",
        seq,
        role,
        content: { blocks },
        provider: null,
        raw: raw ?? null,
        createdAtMs: seq,
        hidden: false,
    };
}

/**
 * 产品契约（annotate-user-ops-unify / vfs-user-ops）：落库与解析真源为
 * `<action name="…">{json}</action>`；旧 `<user-vfs-action kind=…>` 夹具已过时，不再作为解析输入。
 */
const DELETE_ACTION_XML =
    '<action name="delete">\n{"path":"/a.md"}\n</action>';
const BURST_ACTIONS_XML =
    '<action name="delete">\n{"path":"/a.md"}\n</action>\n' +
    '<action name="edit">\n{"path":"/b.md","oldString":"x","newString":"y"}\n</action>';

describe("parseAllUserVfsActionsFromText", () => {
    it("解析 burst 合并的多条 action", () => {
        const actions = UserVfsTurns.parseActions(BURST_ACTIONS_XML);
        assert.equal(actions.length, 2);
        assert.equal(actions[0]?.kind, "delete");
        assert.equal(actions[1]?.method, "edit");
        assert.equal(actions[1]?.hunks.length, 1);
    });
});

describe("matchUserVfsTurnAt", () => {
    it("UA 两段可匹配（LLM 路径）", () => {
        const messages: ChatMessageData[] = [
            msg("u1", 1, "user", [{ type: "text", text: userVfsTurnStorage.wrapActions(DELETE_ACTION_XML) }], {
                metadata: { kind: "user_vfs_action", source: "user", synthetic: true },
            }),
            msg("a1", 2, "assistant", [{ type: "text", text: USER_VFS_TURN_ACK_TEXT }], {
                metadata: { kind: "user_vfs_ack", synthetic: true },
            }),
        ];
        const turn = UserVfsTurns.matchAt(messages, 0);
        assert.ok(turn != null);
        const view = UserVfsTurns.buildView(turn);
        assert.equal(view.id, "u1");
        assert.equal(view.bridgeText, USER_VFS_TURN_ACK_TEXT);
        assert.equal(view.actions.length, 1);
        assert.equal(view.actions[0]?.name, "delete");
    });

    it("hidden UA 对：At 返回 null", () => {
        const hiddenMessages: ChatMessageData[] = [
            msg(
                "u1",
                1,
                "user",
                [{ type: "text", text: userVfsTurnStorage.wrapActions(DELETE_ACTION_XML) }],
                { metadata: { kind: "user_vfs_action", source: "user", synthetic: true } },
            ),
            msg(
                "a1",
                2,
                "assistant",
                [{ type: "text", text: USER_VFS_TURN_ACK_TEXT }],
                { metadata: { kind: "user_vfs_ack", synthetic: true } },
            ),
        ];
        hiddenMessages[0] = { ...hiddenMessages[0]!, hidden: true };
        hiddenMessages[1] = { ...hiddenMessages[1]!, hidden: true };

        assert.equal(UserVfsTurns.matchAt(hiddenMessages, 0), null);
    });

    it("仅 ack hidden 时 At 返回 null", () => {
        const messages: ChatMessageData[] = [
            msg(
                "u1",
                1,
                "user",
                [{ type: "text", text: userVfsTurnStorage.wrapActions(DELETE_ACTION_XML) }],
                { metadata: { kind: "user_vfs_action", source: "user", synthetic: true } },
            ),
            msg(
                "a1",
                2,
                "assistant",
                [{ type: "text", text: USER_VFS_TURN_ACK_TEXT }],
                { metadata: { kind: "user_vfs_ack", synthetic: true } },
            ),
        ];
        messages[1] = { ...messages[1]!, hidden: true };
        assert.equal(UserVfsTurns.matchAt(messages, 0), null);
    });

    it("旧 U-A-U-A 四段不匹配", () => {
        const messages: ChatMessageData[] = [
            msg("u1", 1, "user", [{ type: "text", text: DELETE_ACTION_XML }], {
                metadata: { kind: "user_vfs_action", source: "user", synthetic: true },
            }),
            msg("a1", 2, "assistant", [
                { type: "tool_use", id: "tu1", name: "fs", input: { action: "ls" } },
            ], { metadata: { synthetic: true, actor: "user", toolInputCompressed: true } }),
            msg("u2", 3, "user", [
                { type: "tool_result", toolUseId: "tu1", content: "ok", ok: true },
            ], { metadata: { source: "user", synthetic: true } }),
            msg("a2", 4, "assistant", [{ type: "text", text: "【done】" }], {
                metadata: { kind: "tool_turn_bridge", synthetic: true },
            }),
        ];
        assert.equal(UserVfsTurns.matchAt(messages, 0), null);
    });
});

describe("MessageBodyText.formatForCliPreview", () => {
    it("同一消息多条 tool_result 合并为一个 tool 段", () => {
        const segments = MessageBodyText.formatForCliPreview(
            msg("u2", 3, "user", [
                { type: "tool_result", toolUseId: "tu1", content: "ok", ok: true },
                { type: "tool_result", toolUseId: "tu2", content: "ok", ok: true },
            ]),
        );
        assert.equal(segments.filter((s) => s.role === "tool").length, 1);
        assert.equal(segments[0]?.body, "ok\n\nok");
    });

    it("assistant 的 tool_use 与正文拆成独立段", () => {
        const segments = MessageBodyText.formatForCliPreview(
            msg("a1", 20, "assistant", [
                { type: "text", text: "已完成删除。" },
                {
                    type: "tool_use",
                    id: "call_1",
                    name: "fs",
                    input: { action: "ls", path: "/" },
                },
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
        const segments = MessageBodyText.formatForCliPreview(
            msg("a2", 21, "assistant", [
                { type: "text", text: `回复正文${closeTag}` },
            ]),
        );
        assert.equal(segments[0]?.body, "回复正文");
    });
});
