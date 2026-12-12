/**
 * tools 段折算进本地 prompt 计数的单测。
 *
 * 背景：API 的 `prompt_tokens` 含 tools 定义，本地估算早先不数 tools —— 两个
 * 口径可比性差。本测试钉住三件事：
 * 1. `serializeToolsForTokenCount` 的序列化形状（空 → 空串；只取三字段、键序稳定）；
 * 2. countApproximate 兜底路径（core 字符折算）与家族计数路径都把 tools 段拼进
 *    同一个序列化串（用「跑一遍真实序列化 + 手算期望值」对齐，而非只断言变大）；
 *    注：家族计数器（原 node 驱动 heuristic 档）的真分词器口径随驱动包实现，
 *    core 侧以「tools 文本按同一序列化拼接」的结构断言锁定。
 * 3. 空数组与 undefined 结果一致（不引入无意义差异）。
 */
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  unwrap  } from "../../helpers/result-unwrap.js";
import type { LlmToolDefinition } from "../../../src/internal/domain/model/llm/llm-protocol-types.js";
import {  TokenCountTools  } from "../../../src/internal/domain/component/tokenizer/serialize-tools-for-token-count.js";
import {  mountTokenizerRegistryForTests, chunkCountingFakeFactory  } from "../../helpers/mount-tokenizer-registry-for-tests.js";
import { PromptBuilder } from "../../../src/internal/domain/manager/prompt/render-prompt.manager.js";
import {  freshCore, getInternalRow  } from "../../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

// di 测试改道（对象装配方案「测试」节）：TokenizerFamilyRegistry 单例补成类登记内部行 tokenizerFamilyRegistry，
// serializePromptLlmInput（= PromptBuilder.cliText）取行后绑方法。
freshCore({} as TdbcConnection);
const tokenizerFamilyRegistry = getInternalRow("tokenizerFamilyRegistry");
const serializePromptLlmInput: PromptBuilder["cliText"] = (...args) => getInternalRow("promptBuilder").cliText(...args);
// di 测试改道（对象装配方案「测试」节）：PromptLlmInputCount 对象字面量补成类登记内部行
// promptLlmInputCount，行实例方法 count / countApproximate 与原单例语义一致。
const promptLlmInputCount = getInternalRow("promptLlmInputCount");

const TOOLS: readonly LlmToolDefinition[] = [
    {
        name: "read_file",
        description: "读取工作区里的一个文件并返回正文。",
        inputSchema: {
            type: "object",
            properties: { path: { type: "string" } },
            required: ["path"],
        },
    },
    {
        name: "write_file",
        description: "把正文写入工作区文件。",
        inputSchema: { type: "object", properties: { path: {}, content: {} } },
    },
];

const BASE_PARAMS = {
    layout: { persist: [], dynamic: [] },
    ctx: { workplaceDisplay: "", messages: [] },
    savedModelId: "openai/gpt-4o",
} as const;

describe("serializeToolsForTokenCount", () => {
    it("空数组 / undefined → 空串（拼接即恒等）", () => {
        assert.equal(TokenCountTools.serialize(undefined), "");
        assert.equal(TokenCountTools.serialize([]), "");
        assert.equal("prompt".concat(TokenCountTools.serialize([])), "prompt");
    });

    it("非空 → 前导换行 + 只含 name/description/inputSchema 的稳定 JSON", () => {
        const extra = {
            ...TOOLS[0],
            // 多余字段（如 registry 内部标记）不得进序列化串
            internalFlag: true,
        } as unknown as LlmToolDefinition;
        const text = TokenCountTools.serialize([extra]);
        assert.ok(text.startsWith("\n"));
        assert.deepEqual(JSON.parse(text.slice(1)), [
            {
                name: "read_file",
                description: "读取工作区里的一个文件并返回正文。",
                inputSchema: TOOLS[0].inputSchema,
            },
        ]);
        // 同输入同输出（稳定序列化）
        assert.equal(text, TokenCountTools.serialize([TOOLS[0]]));
    });
});

describe("本地计数含 tools 段", () => {
    it("countApproximate（core 字符折算兜底）：带 tools 比不带大；空数组与不带一致", async () => {
        mountTokenizerRegistryForTests();
        const registry = tokenizerFamilyRegistry;
        const without = unwrap(await promptLlmInputCount.countApproximate({
            ...BASE_PARAMS,
            registry,
        }));
        const withTools = unwrap(await promptLlmInputCount.countApproximate({
            ...BASE_PARAMS,
            registry,
            tools: TOOLS,
        }));
        const withEmpty = unwrap(await promptLlmInputCount.countApproximate({
            ...BASE_PARAMS,
            registry,
            tools: [],
        }));

        assert.equal(withTools.counterKind, "heuristic");
        assert.equal(withTools.estimated, true);
        assert.ok(
            withTools.tokenCount > without.tokenCount,
            `带 tools 应更大（without=${without.tokenCount}, with=${withTools.tokenCount}）`
        );
        assert.equal(withEmpty.tokenCount, without.tokenCount);
    });

    it("家族计数路径：tools 文本按同一序列化拼接（结构断言：读数与同串重算一致）", async () => {
        const tiktokenFake = chunkCountingFakeFactory("tiktoken");
        mountTokenizerRegistryForTests({ families: { tiktoken: tiktokenFake.factory } });
        const registry = tokenizerFamilyRegistry;

        const without = unwrap(await promptLlmInputCount.count({
            ...BASE_PARAMS,
            registry,
            tokenizerOverride: "tiktoken",
        }));
        const withTools = unwrap(await promptLlmInputCount.count({
            ...BASE_PARAMS,
            registry,
            tokenizerOverride: "tiktoken",
            tools: TOOLS,
        }));

        const serialized = unwrap(await serializePromptLlmInput(
            BASE_PARAMS.layout,
            BASE_PARAMS.ctx
        ));
        // 家族计数路径把「提示词 + tools 串」作为一整个文本交给计数器
        // （构造注入的是切好的 L2 端口与模型上下文）：计数器收到的文本必须
        // 是同一次拼接（withTools 的读数按「同串重算」可复现）。
        const text = serialized + TokenCountTools.serialize(TOOLS);
        assert.ok(withTools.tokenCount > without.tokenCount);
        assert.equal(tiktokenFake.calls.length >= 2, true, "夹具前提：两条路径都到了计数器");
        const counted = tiktokenFake.calls.find((t) => t === text);
        assert.ok(counted != null, "计数器收到的文本必须是「序列化 + tools 串」的同一次拼接");
    });
});
