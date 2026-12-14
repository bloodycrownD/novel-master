/**
 * annotate-workplace-ux-fix：常驻工作区 schema / 注入（T-WP1–T-WP6）。
 */
import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  Result  } from "../../src/api/common/errors/either.js";
import {  SerializationDecode  } from "../../src/api/common/serialization/decode.js";
import {  SerializationEncode  } from "../../src/api/common/serialization/encode.js";
import type { ZodType } from "zod";

/** decode 已改返回 Result（四期签名）：测试内统一解包——Ok 取 value，Err 抛 error。 */
function decode<T>(raw: unknown, schema: ZodType<T>): T {
    return unwrap(SerializationDecode.decode(raw, schema));
}
import { AppErrorOps } from "@novel-master/core/common";
import {  agentDefinitionSchema  } from "../../src/internal/domain/model/agent/agent-definition.schema.js";
import { DEFAULT_WORKPLACE_ASSISTANT_TEXT } from "@novel-master/core/model/prompt"
import { PromptBuilder } from "../../src/internal/domain/manager/prompt/render-prompt.manager.js";
import { MessageBodyText } from "../../src/internal/domain/component/chat/message-body-text.js";
import {  WORKPLACE_TRUE_COMPAT_ASSISTANT_TEXT  } from "../../src/api/model/prompt/agent-prompt-layout.js";
import { WorkplaceDisplayAssembler } from "../../src/internal/domain/manager/workplace/assemble-workplace-display.manager.js";
import {  WorkplaceDisplay  } from "../../src/internal/domain/component/workplace/workplace-display.js";
import {  AgentPromptLayoutValidate  } from "../../src/internal/domain/component/agent/validate-agent-prompt-layout.js";
import type { AgentPromptLayout } from "../../src/api/model/prompt/agent-prompt-layout.js";
import {  createMemorySessionKkv, mockWorkplaceService  } from "../helpers/prompt-layout-test-helpers.js";
import {  tCore  } from "../helpers/core-i18n.js";
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

// di 测试改道（对象装配方案「测试」节）：PromptBuilder 补成类登记内部行，静态调用改取行后调实例方法。
freshCore({} as TdbcConnection);
const promptBuilder: PromptBuilder = getInternalRow("promptBuilder");

const fixedNow = new Date(2026, 4, 24, 9, 0, 0);
const emptyPrompts = { persist: {}, dynamic: {} };

function countTag(haystack: string, tag: string): number {
    let n = 0;
    let i = 0;
    while (true) {
        const at = haystack.indexOf(tag, i);
        if (at < 0) {
            return n;
        }
        n += 1;
        i = at + tag.length;
    }
}


/** Outcome 收窄：本文件用例只关心 completed 分支（中止语义在 abort-fingerprint 套件）。 */
async function assembleDisplay(...args: Parameters<typeof WorkplaceDisplayAssembler.assemble>) {
    return outcomeValue(await WorkplaceDisplayAssembler.assemble(...args));
}

describe("workplace schema / wire（T-WP1–T-WP3）", () => {
    it("T-WP1: decode workplace:true → 域开启且文案【done】", () => {
        const def = decode(
            {
                schemaVersion: 1,
                name: "compat",
                prompts: { ...emptyPrompts, workplace: true },
            },
            agentDefinitionSchema
        );
        assert.equal(def.prompts.workplace, WORKPLACE_TRUE_COMPAT_ASSISTANT_TEXT);
        assert.equal(def.prompts.workplace, "【done】");
    });

    it('T-WP2: decode workplace:"i have seen workplace" → 原文案；toWire 写 string', () => {
        const def = decode(
            {
                schemaVersion: 1,
                name: "custom",
                prompts: {
                    ...emptyPrompts,
                    workplace: DEFAULT_WORKPLACE_ASSISTANT_TEXT,
                },
            },
            agentDefinitionSchema
        );
        assert.equal(def.prompts.workplace, DEFAULT_WORKPLACE_ASSISTANT_TEXT);
        // encode 已改返回 Result（五期签名）：unwrap 解包后取 wire。
        const wire = unwrap(SerializationEncode.encode(def, agentDefinitionSchema)) as {
            prompts: { workplace?: boolean | string };
        };
        assert.equal(wire.prompts.workplace, DEFAULT_WORKPLACE_ASSISTANT_TEXT);
        assert.equal(typeof wire.prompts.workplace, "string");
    });

    it('T-WP3: workplace:"" 或仅空白 → 校验失败', () => {
        assert.throws(
            () =>
                decode(
                    {
                        schemaVersion: 1,
                        name: "empty",
                        prompts: { ...emptyPrompts, workplace: "" },
                    },
                    agentDefinitionSchema
                ),
            // 裁决 I（spec §18）把布局校验上移消费侧后，decode 出口不再抛
            // PROMPT_INVALID_LAYOUT；空白 workplace 由 schema 层 promptsWorkplaceSchema
            // 的 trim 非空 refine 拦截（CONFIG_DECODE_INVALID_SCHEMA，文案与布局层同义）。
            // 消费侧布局校验的拒绝仍由后半段 validateFromMaps 断言兜住。
            (e: unknown) =>
                AppErrorOps.is(e, "CONFIG_DECODE_INVALID_SCHEMA") && /workplace/.test(e.message)
        );
        const blank = AgentPromptLayoutValidate.validateFromMaps({}, {}, undefined, {
            workplace: "   ",
        });
        assert.ok(!blank.ok);
        assert.match(
            blank.error.messageKey != null
                ? tCore({ key: blank.error.messageKey, params: blank.error.messageParams })
                : blank.error.message,
            /workplace/
        );
    });
});

describe("workplace assemble / render（T-WP4–T-WP5）", () => {
    it("T-WP4: render 路径 user body 恰好一层 <workplace>；renderFileBlock 本身不包", async () => {
        const file = WorkplaceDisplay.renderFileBlock({
            logicalPath: "/a.md",
            mtimeMs: 1,
            display: "full",
            content: "hello",
        });
        const inner = WorkplaceDisplay.joinFileBlocks([file]);
        assert.ok(inner.includes("<file "));
        assert.equal(inner.includes("<workplace>"), false);

        const layout: AgentPromptLayout = {
            workplace: DEFAULT_WORKPLACE_ASSISTANT_TEXT,
            persist: [],
            dynamic: [],
        };
        const wrapped = `<workplace>\n${inner}\n</workplace>`;
        registerInternalRow("sessionKkv", createMemorySessionKkv());
        const input = unwrap(await promptBuilder.llmInput(layout, {
            workplaceDisplay: wrapped,
            messages: [],
            now: fixedNow,
        }));
        const userBody = MessageBodyText.fromBlocks(input.messages[0]!.content.blocks);
        assert.equal(countTag(userBody, "<workplace>"), 1);
        assert.equal(countTag(userBody, "</workplace>"), 1);
        assert.ok(userBody.includes("<file "));
        assert.equal(userBody.includes("<<workplace>"), false);
        assert.equal(userBody.includes("<workplace>\n<workplace>"), false);

        const emptyOut = await assembleDisplay(
            { kind: "session", projectId: "p", sessionId: "s" },
            {
                // 对象装配拍板②：会话 KKV 改经 CoreContainer 取内部行当代实例，deps 不再收——
                // 用例先登记内存假件（freshCore 同一代内 register 盖条目）。
                // evaluateRuleView port 已改返回 Result<WorkplaceRuleView, AppError>，内联 mock 同形
                workplace: {
                    scope: { kind: "session", projectId: "p", sessionId: "s" },
                    evaluateRuleView: async () => Result.ok({rows: [], displayByPath: new Map()}),
                } as never,
                vfs: { read: async () => Result.ok({ content: "x", mtimeMs: 1 }) } as never,
                layout,
            }
        );
        assert.equal(emptyOut.workplaceDisplay, "");
    });

    it("T-WP5: assistant prompt:workplace:done 等于配置文案（非强制【done】）", async () => {
        const custom = "i have seen workplace";
        const layout: AgentPromptLayout = {
            workplace: custom,
            persist: [],
            dynamic: [],
        };
        const input = unwrap(await promptBuilder.llmInput(layout, {
            workplaceDisplay: "<workplace>\n<body/>\n</workplace>",
            messages: [],
            now: fixedNow,
        }));
        assert.equal(input.messages[1]!.id, "prompt:workplace:done");
        assert.equal(MessageBodyText.fromBlocks(input.messages[1]!.content.blocks), custom);
        assert.notEqual(MessageBodyText.fromBlocks(input.messages[1]!.content.blocks), "【done】");

        const segments = unwrap(await promptBuilder.assemble(layout, {
            workplaceDisplay: "<workplace>\n<body/>\n</workplace>",
            messages: [],
            now: fixedNow,
        }));
        const done = segments.find((s) => s.id === "prompt-workplace-done");
        assert.equal(done?.body, custom);
    });

    it("T-WP5b: 历史桥文案【done】与常驻文案解耦（桥机制已移除）", () => {
        assert.notEqual(DEFAULT_WORKPLACE_ASSISTANT_TEXT, "【done】");
    });
});
