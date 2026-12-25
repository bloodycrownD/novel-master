/**
 * normalize-for-llm-export 单测（spec §测试策略表）。
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import type { NovelMasterChatMessage } from "../../src/api/model/message/message.js";
import { Result } from "../../src/api/common/errors/result.js";
import {  LlmExport  } from "../../src/internal/domain/manager/prompt/normalize-for-llm-export.manager.js";
import {  MessageBodyText  } from "../../src/internal/domain/component/message/message-body-text-formatter.js";
import {  freshCore, getInternalRow  } from "../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

// di 测试改道（对象装配方案「测试」节）：LlmExport 补成类登记内部行，静态调用改取行后调实例方法。
freshCore({} as TdbcConnection);
const llmExport: LlmExport = getInternalRow("llmExport");

function msg(
    role: string,
    text: string,
    options?: {
        readonly id?: string;
        readonly raw?: Record<string, unknown> | null;
        readonly blocks?: NovelMasterChatMessage["content"]["blocks"];
    }
): NovelMasterChatMessage {
    const blocks =
        options?.blocks ?? (text === "" ? [] : [{ type: "text" as const, text }]);
    return {
        id: options?.id ?? `m-${role}`,
        sessionId: "s1",
        seq: 1,
        role,
        content: { blocks },
        provider: null,
        raw: options?.raw ?? null,
        createdAtMs: 0,
        hidden: false,
    };
}

describe("llmExport.normalize", () => {
    it("persist 区内连续 user 纯文本 merge", () => {
        const messages = [
            msg("user", "a", { id: "p1" }),
            msg("user", "b", { id: "p2" }),
        ];
        const out = llmExport.normalize(messages, "anthropic", {
            persistCount: 2,
            dynamicCount: 0,
        });
        assert.equal(out.length, 1);
        assert.equal(MessageBodyText.fromBlocks(out[0]!.content.blocks), "a\n\nb");
        assert.equal(out[0]!.id, "p1");
    });

    it("persist 与 chat 跨区不 merge", () => {
        const messages = [
            msg("user", "persist", { id: "p1" }),
            msg("user", "chat", { id: "c1" }),
        ];
        const out = llmExport.normalize(messages, "anthropic", {
            persistCount: 1,
            dynamicCount: 0,
        });
        assert.equal(out.length, 2);
        assert.equal(MessageBodyText.fromBlocks(out[0]!.content.blocks), "persist");
        assert.equal(MessageBodyText.fromBlocks(out[1]!.content.blocks), "chat");
    });

    it("vfs 段（metadata.kind）不与 plain chat merge", () => {
        const vfsAction = msg(
            "user",
            '<action name="delete">\n{"path":"/x"}\n</action>',
            {
                id: "vfs1",
                raw: { metadata: { kind: "user_vfs_action", source: "user" } },
            },
        );
        const plain = msg("user", "hello", { id: "c1" });
        const out = llmExport.normalize([vfsAction, plain], "anthropic", {
            persistCount: 0,
            dynamicCount: 0,
        });
        assert.equal(out.length, 2);
    });

    it("含 tool 块不 merge", () => {
        const text = msg("user", "a", { id: "u1" });
        const tool = msg("user", "", {
            id: "u2",
            blocks: [{ type: "tool_result", toolUseId: "tu_1", tool: "read", result: Result.ok("ok") }],
        });
        const out = llmExport.normalize([text, tool], "anthropic", {
            persistCount: 0,
            dynamicCount: 0,
        });
        assert.equal(out.length, 2);
    });

    it("UA 两条不拆分（条数保持）", () => {
        const ua = [
            msg(
                "user",
                '<system-message>\n<action name="delete">\n{"path":"/x"}\n</action>\n</system-message>',
                {
                    id: "u1",
                    raw: { metadata: { kind: "user_vfs_action", source: "user" } },
                },
            ),
            msg("assistant", "收到通知", {
                id: "a1",
                raw: { metadata: { kind: "user_vfs_ack", synthetic: true } },
            }),
        ];
        const out = llmExport.normalize(ua, "anthropic", {
            persistCount: 0,
            dynamicCount: 0,
        });
        assert.equal(out.length, 2);
    });

    it("OpenAI 剔除空 tool_turn_bridge", () => {
        const bridge = msg("assistant", "", {
            id: "bridge",
            raw: { metadata: { kind: "tool_turn_bridge", synthetic: true } },
        });
        const chat = msg("user", "hi", { id: "c1" });
        const out = llmExport.normalize([chat, bridge], "openai", {
            persistCount: 0,
            dynamicCount: 0,
        });
        assert.equal(out.length, 1);
        assert.equal(out[0]!.id, "c1");
    });

    it("T-WT9: worktree 双消息 persistCount=2 与 chat 跨区不 merge", () => {
        const messages = [
            msg("user", "tree", { id: "prompt:workplace" }),
            msg("assistant", "【done】", {
                id: "prompt:workplace:done",
            }),
            msg("user", "chat", { id: "c1" }),
        ];
        const out = llmExport.normalize(messages, "anthropic", {
            persistCount: 2,
            dynamicCount: 0,
        });
        assert.equal(out.length, 3);
        assert.equal(MessageBodyText.fromBlocks(out[0]!.content.blocks), "tree");
        assert.equal(MessageBodyText.fromBlocks(out[1]!.content.blocks), "【done】");
        assert.equal(MessageBodyText.fromBlocks(out[2]!.content.blocks), "chat");
    });

    it("T-PR1: 已 wrap 的带 attachments user 不与相邻 plain user merge", () => {
        const withAtt: NovelMasterChatMessage = {
            ...msg("user", "<attachment>\n  <attach></attach>\n</attachment>\n<user-input>\nhi\n</user-input>", {
                id: "u-att",
            }),
            attachments: [
                {
                    name: "/a.md",
                    source: "attach",
                    type: "text",
                    content: null,
                    path: "/a.md",
                },
            ],
        };
        const plain = msg("user", "next", { id: "u-plain" });
        const out = llmExport.normalize([withAtt, plain], "anthropic", {
            persistCount: 0,
            dynamicCount: 0,
        });
        assert.equal(out.length, 2);
        assert.equal(out[0]!.id, "u-att");
        assert.equal(out[1]!.id, "u-plain");
    });

    it("T-PR2: llmExport.normalize 仍为 sync（无 Promise / 无 async）", () => {
        const result = llmExport.normalize(
            [msg("user", "a"), msg("user", "b")],
            "anthropic",
        );
        assert.equal(typeof (result as { then?: unknown }).then, "undefined");
        assert.ok(Array.isArray(result));
        assert.equal(
            llmExport.normalize.constructor.name,
            "Function",
            "须为普通 sync function，而非 AsyncFunction",
        );
    });
});
