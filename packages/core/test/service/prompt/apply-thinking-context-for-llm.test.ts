/**
 * applyThinkingContextForLlm 单测（spec §测试策略 T-TC1 ~ T-TC8、T-PV2 纯函数部分；
 * 开态为容量 1 语义——见 spec「实现偏离记录」）。
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import type { ChatMessageData } from "@/api/model/chat/message.js";
import type { ContentBlock } from "@/api/model/chat/content-block.js";
import {  ThinkingContext  } from "../../../src/internal/domain/manager/prompt/apply-thinking-context-for-llm.manager.js";

function msg(
    role: string,
    options?: {
        readonly id?: string;
        readonly raw?: Record<string, unknown> | null;
        readonly blocks?: readonly ContentBlock[];
    },
): ChatMessageData {
    const blocks = options?.blocks ?? [{ type: "text" as const, text: "t" }];
    return {
        id: options?.id ?? `m-${role}-${Math.random().toString(36).slice(2)}`,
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

function user(text: string, id?: string): ChatMessageData {
    return msg("user", { id, blocks: [{ type: "text", text }] });
}

function toolResultUser(toolUseId: string, id?: string): ChatMessageData {
    return msg("user", {
        id,
        blocks: [{ type: "tool_result", toolUseId, content: "ok" }],
    });
}

function assistantThinking(options?: {
    readonly id?: string;
    readonly withToolUse?: boolean;
    readonly withRedacted?: boolean;
    readonly withSignature?: boolean;
    readonly text?: string;
}): ChatMessageData {
    const blocks: ContentBlock[] = [
        {
            type: "thinking",
            text: options?.text ?? "思考中…",
            ...(options?.withSignature
                ? { thinkingSignature: "sig-abc123" }
                : {}),
        },
    ];
    if (options?.withRedacted) {
        blocks.push({ type: "redacted_thinking", data: "opaque-data" });
    }
    blocks.push({ type: "text", text: "回答" });
    if (options?.withToolUse) {
        blocks.push({
            type: "tool_use",
            id: `tu_${options.id ?? "x"}`,
            name: "read",
            input: {},
        });
    }
    return msg("assistant", { id: options?.id, blocks });
}

function thinkingBlocks(message: ChatMessageData): ContentBlock[] {
    return message.content.blocks.filter(
        (block) =>
            block.type === "thinking" || block.type === "redacted_thinking",
    );
}

describe("applyThinkingContextForLlm", () => {
    it("T-TC1 开·全量保留：所有 assistant 的 thinking 原样回传（标准方案）", () => {
        const a1 = assistantThinking({ id: "a1", withSignature: true });
        const a2 = assistantThinking({ id: "a2", withSignature: true });
        const messages = [user("u1", "u-1"), a1, user("u2", "u-2"), a2];
        const out = ThinkingContext.applyForLlm(messages, {
            enabled: true,
            protocol: "anthropic",
            retainProtocolMinimum: true,
            requestThinkingEnabled: true,
        });
        assert.equal(out[1], a1);
        assert.equal(out[3], a2);
        assert.deepEqual(out[1]!.content.blocks, a1.content.blocks);
        assert.equal(out[0], messages[0]);
        assert.equal(out[2], messages[2]);
    });

    it("T-TC1 开·多轮全量：三轮 thinking 全部保留", () => {
        const a1 = assistantThinking({ id: "a1", withSignature: true });
        const a2 = assistantThinking({ id: "a2", withSignature: true });
        const a3 = assistantThinking({ id: "a3", withSignature: true });
        const out = ThinkingContext.applyForLlm(
            [user("u1", "u-1"), a1, user("u2", "u-2"), a2, user("u3", "u-3"), a3],
            {
                enabled: true,
                protocol: "anthropic",
                retainProtocolMinimum: true,
                requestThinkingEnabled: true,
            },
        );
        assert.equal(out[1], a1);
        assert.equal(out[3], a2);
        assert.equal(out[5], a3);
    });

    it("T-TC2 开·工具循环全量保留：循环内全部 assistant 的 thinking/redacted 原样回传（签名、顺序不变）", () => {
        const u = user("u1", "u-1");
        const a1 = assistantThinking({ id: "a1", withToolUse: true, withSignature: true });
        const r1 = toolResultUser("tu_a1", "r-1");
        const a2 = assistantThinking({
            id: "a2",
            withToolUse: true,
            withRedacted: true,
            withSignature: true,
        });
        const r2 = toolResultUser("tu_a2", "r-2");
        const out = ThinkingContext.applyForLlm([u, a1, r1, a2, r2], {
            enabled: true,
            protocol: "anthropic",
            retainProtocolMinimum: true,
            requestThinkingEnabled: true,
        });
        assert.equal(out[1], a1);
        assert.equal(out[3], a2);
        assert.deepEqual(out[3]!.content.blocks, a2.content.blocks);
    });

    it("T-TC2 开·跨轮纯文本回复的思考保留：非工具回复的 thinking 同样回传", () => {
        const a1 = assistantThinking({ id: "a1", withSignature: true });
        const out = ThinkingContext.applyForLlm(
            [user("u1", "u-1"), a1, user("u2", "u-2")],
            {
                enabled: true,
                protocol: "anthropic",
                retainProtocolMinimum: true,
                requestThinkingEnabled: true,
            },
        );
        assert.equal(out[1], a1);
    });

    it("T-TC3 关·anthropic 最低保留：仅最后一条含 tool_use 的 assistant 保留，其余全剥", () => {
        const u = user("u1", "u-1");
        const a1 = assistantThinking({ id: "a1", withToolUse: true, withSignature: true });
        const r1 = toolResultUser("tu_a1", "r-1");
        const a2 = assistantThinking({
            id: "a2",
            withToolUse: true,
            withRedacted: true,
            withSignature: true,
        });
        const r2 = toolResultUser("tu_a2", "r-2");
        const out = ThinkingContext.applyForLlm([u, a1, r1, a2, r2], {
            enabled: false,
            protocol: "anthropic",
            retainProtocolMinimum: true,
            requestThinkingEnabled: true,
        });
        assert.equal(thinkingBlocks(out[1]!).length, 0);
        assert.equal(out[3], a2);
        assert.deepEqual(thinkingBlocks(out[3]!), [
            { type: "thinking", text: "思考中…", thinkingSignature: "sig-abc123" },
            { type: "redacted_thinking", data: "opaque-data" },
        ]);
    });

    it("T-TC3 关·已完结工具循环不触发最低保留：最后一条 assistant 无 tool_use 时全剥", () => {
        const u1 = user("u1", "u-1");
        const a1 = assistantThinking({ id: "a1", withToolUse: true, withSignature: true });
        const r1 = toolResultUser("tu_a1", "r-1");
        const a2 = msg("assistant", { id: "a2" });
        const u2 = user("u2", "u-2");
        const out = ThinkingContext.applyForLlm([u1, a1, r1, a2, u2], {
            enabled: false,
            protocol: "anthropic",
            retainProtocolMinimum: true,
            requestThinkingEnabled: true,
        });
        assert.equal(thinkingBlocks(out[1]!).length, 0);
    });

    it("T-TC3 关·档位 off（requestThinkingEnabled false）时全部剥离、无任何最低保留", () => {
        const u = user("u1", "u-1");
        const a1 = assistantThinking({ id: "a1", withToolUse: true, withSignature: true });
        const r1 = toolResultUser("tu_a1", "r-1");
        const a2 = assistantThinking({
            id: "a2",
            withToolUse: true,
            withRedacted: true,
            withSignature: true,
        });
        const r2 = toolResultUser("tu_a2", "r-2");
        const out = ThinkingContext.applyForLlm([u, a1, r1, a2, r2], {
            enabled: false,
            protocol: "anthropic",
            retainProtocolMinimum: true,
            requestThinkingEnabled: false,
        });
        for (const message of out) {
            assert.equal(thinkingBlocks(message).length, 0);
        }
    });

    it("T-TC4 关·gemini 同规则保留", () => {
        const u = user("u1", "u-1");
        const a1 = assistantThinking({ id: "a1", withToolUse: true, withSignature: true });
        const r1 = toolResultUser("tu_a1", "r-1");
        const out = ThinkingContext.applyForLlm([u, a1, r1], {
            enabled: false,
            protocol: "gemini",
            retainProtocolMinimum: true,
            requestThinkingEnabled: true,
        });
        assert.equal(out[1], a1);
    });

    it("T-TC4 关·openai 全剥（无最低保留）", () => {
        const u = user("u1", "u-1");
        const a1 = assistantThinking({ id: "a1", withToolUse: true, withSignature: true });
        const r1 = toolResultUser("tu_a1", "r-1");
        const out = ThinkingContext.applyForLlm([u, a1, r1], {
            enabled: false,
            protocol: "openai",
            retainProtocolMinimum: true,
            requestThinkingEnabled: true,
        });
        assert.equal(thinkingBlocks(out[1]!).length, 0);
    });

    it("T-TC4 开·openai 行为与 anthropic 相同口径（剥离不改变 openai 过滤语义）", () => {
        const a1 = assistantThinking({ id: "a1", withSignature: true });
        const a2 = assistantThinking({ id: "a2", withSignature: true });
        const messages = [user("u1", "u-1"), a1, user("u2", "u-2"), a2];
        const anthropicOut = ThinkingContext.applyForLlm(messages, {
            enabled: true,
            protocol: "anthropic",
            retainProtocolMinimum: true,
            requestThinkingEnabled: true,
        });
        const openaiOut = ThinkingContext.applyForLlm(messages, {
            enabled: true,
            protocol: "openai",
            retainProtocolMinimum: true,
            requestThinkingEnabled: true,
        });
        assert.deepEqual(openaiOut, anthropicOut);
    });

    it("T-TC5 全量保留不依赖 user 消息：无任何 user 输入时 assistant 思考仍保留", () => {
        const a1 = assistantThinking({ id: "a1", withSignature: true });
        const r1 = toolResultUser("tu_a1", "r-1");
        const out = ThinkingContext.applyForLlm([a1, r1], {
            enabled: true,
            protocol: "anthropic",
            retainProtocolMinimum: true,
            requestThinkingEnabled: true,
        });
        assert.equal(out[0], a1);
    });

    it("T-TC5 全量保留不受消息形态影响：user_vfs_action、tool_turn_bridge、tool_result 载体、无 user 消息均不改变保留集合", () => {
        const u1 = user("u1", "u-1");
        const a1 = assistantThinking({ id: "a1", withSignature: true });
        const vfsAction = msg("user", {
            id: "vfs-1",
            raw: { metadata: { kind: "user_vfs_action", source: "user" } },
        });
        const bridge = msg("assistant", {
            id: "bridge-1",
            raw: { metadata: { kind: "tool_turn_bridge", synthetic: true } },
        });
        const a2 = assistantThinking({ id: "a2", withSignature: true });
        const r2 = toolResultUser("tu_a2", "r-2");
        const out = ThinkingContext.applyForLlm([u1, a1, vfsAction, bridge, a2, r2], {
            enabled: true,
            protocol: "anthropic",
            retainProtocolMinimum: true,
            requestThinkingEnabled: true,
        });
        assert.equal(out[1], a1);
        assert.equal(out[4], a2);
    });

    it("T-TC6 不可变性：开态返回原数组引用；关态剥离时被剥消息新对象、无变更消息原引用、入参不被修改", () => {
        const u1 = user("u1", "u-1");
        const a1 = assistantThinking({ id: "a1", withSignature: true });
        const u2 = user("u2", "u-2");
        const a2 = assistantThinking({ id: "a2", withSignature: true });
        const input = [u1, a1, u2, a2];
        const snapshot = JSON.stringify(input);

        // 开态：全量保留，元素保持原引用（浅拷贝新数组）
        const onOut = ThinkingContext.applyForLlm(input, {
            enabled: true,
            protocol: "anthropic",
            retainProtocolMinimum: true,
            requestThinkingEnabled: true,
        });
        assert.equal(onOut.length, input.length);
        assert.equal(onOut[0], u1);
        assert.equal(onOut[1], a1);
        assert.equal(onOut[2], u2);
        assert.equal(onOut[3], a2);

        // 关态（openai，全剥）：被剥消息新对象，其余原引用，入参不变
        const offOut = ThinkingContext.applyForLlm(input, {
            enabled: false,
            protocol: "openai",
            retainProtocolMinimum: true,
            requestThinkingEnabled: true,
        });
        assert.equal(offOut[0], u1);
        assert.equal(offOut[2], u2);
        assert.notEqual(offOut[1], a1);
        assert.equal(a1.content.blocks.length, 2);
        assert.equal(JSON.stringify(input), snapshot);
    });

    it("T-TC7 全量保留不受 prompt: 合成消息影响：persist / dynamic / workplace / skills 区 user 合成消息不改变保留集合", () => {
        const u1 = user("u1", "u-1");
        const a1 = assistantThinking({ id: "a1", withSignature: true });
        const u2 = user("u2", "u-2");
        const a2 = assistantThinking({ id: "a2", withSignature: true });
        const syntheticUser = msg("user", {
            id: "prompt:dynamic",
            blocks: [{ type: "text", text: "<dynamic/>" }],
        });
        const syntheticWorkplace = msg("user", {
            id: "prompt:workplace",
            blocks: [{ type: "text", text: "<workplace/>" }],
        });
        const syntheticSkills = msg("user", {
            id: "prompt:skills",
            blocks: [{ type: "text", text: "<skills/>" }],
        });
        const out = ThinkingContext.applyForLlm([
            u1,
            a1,
            u2,
            a2,
            syntheticUser,
            syntheticWorkplace,
            syntheticSkills,
        ], {
            enabled: true,
            protocol: "anthropic",
            retainProtocolMinimum: true,
            requestThinkingEnabled: true,
        });
        assert.equal(out[1], a1);
        assert.equal(out[3], a2);
    });

    it("T-TC8 档位前置全局门：开态 + 档位 off 时全部剥离（容量 1 保留也不生效）", () => {
        const u = user("u1", "u-1");
        const a1 = assistantThinking({ id: "a1", withToolUse: true, withSignature: true });
        const r1 = toolResultUser("tu_a1", "r-1");
        const a2 = assistantThinking({
            id: "a2",
            withToolUse: true,
            withRedacted: true,
            withSignature: true,
        });
        const r2 = toolResultUser("tu_a2", "r-2");
        for (const protocol of ["anthropic", "gemini"] as const) {
            const out = ThinkingContext.applyForLlm([u, a1, r1, a2, r2], {
                enabled: true,
                protocol,
                retainProtocolMinimum: true,
                requestThinkingEnabled: false,
            });
            for (const message of out) {
                assert.equal(thinkingBlocks(message).length, 0, protocol);
            }
        }
    });

    it("T-TC8 关态 + 档位 off 的输出与开态 + 档位 off 一致", () => {
        const u = user("u1", "u-1");
        const a1 = assistantThinking({ id: "a1", withToolUse: true, withSignature: true });
        const r1 = toolResultUser("tu_a1", "r-1");
        const input = [u, a1, r1];
        const onOff = ThinkingContext.applyForLlm(input, {
            enabled: true,
            protocol: "anthropic",
            retainProtocolMinimum: true,
            requestThinkingEnabled: false,
        });
        const offOff = ThinkingContext.applyForLlm(input, {
            enabled: false,
            protocol: "anthropic",
            retainProtocolMinimum: true,
            requestThinkingEnabled: false,
        });
        assert.deepEqual(offOff, onOff);
    });

    it("T-PV2 预览口径：retainProtocolMinimum false 时关态输出不含任何 thinking；开态全量保留与 wire 可见集合一致；含合成消息两侧剥离集合一致", () => {
        const u = user("u1", "u-1");
        const a1 = assistantThinking({ id: "a1", withToolUse: true, withSignature: true });
        const r1 = toolResultUser("tu_a1", "r-1");
        const a2 = assistantThinking({ id: "a2", withToolUse: true, withRedacted: true });

        // 关态预览：协议最低保留不进预览
        const previewOff = ThinkingContext.applyForLlm([u, a1, r1], {
            enabled: false,
            protocol: "anthropic",
            retainProtocolMinimum: false,
            requestThinkingEnabled: true,
        });
        for (const message of previewOff) {
            assert.equal(thinkingBlocks(message).length, 0);
        }

        // wire 形态（含 prompt: 合成消息）与预览形态（无合成消息）开态剥离集合一致：
        // 全量保留不依赖消息形态，两侧天然一致
        const synthetic = msg("user", {
            id: "prompt:dynamic",
            blocks: [{ type: "text", text: "<dynamic/>" }],
        });
        const wireInput = [u, a1, r1, a2, synthetic];
        const previewInput = [u, a1, r1, a2];
        const wireOut = ThinkingContext.applyForLlm(wireInput, {
            enabled: true,
            protocol: "anthropic",
            retainProtocolMinimum: true,
            requestThinkingEnabled: true,
        });
        const previewOut = ThinkingContext.applyForLlm(previewInput, {
            enabled: true,
            protocol: "anthropic",
            retainProtocolMinimum: false,
            requestThinkingEnabled: true,
        });
        const wireSet = wireOut
            .slice(0, 4)
            .map((message) => thinkingBlocks(message).length)
            .join(",");
        const previewSet = previewOut
            .map((message) => thinkingBlocks(message).length)
            .join(",");
        assert.equal(previewSet, wireSet);
    });
});
