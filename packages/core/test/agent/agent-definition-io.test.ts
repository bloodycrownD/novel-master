import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { SerializationParseText, SerializationStringifyText } from "@novel-master/core/common";
import {  SerializationDecode  } from "../../src/api/common/serialization/serialization-decode.js";
import {  type EncodableSchema, SerializationEncode  } from "../../src/api/common/serialization/serialization-encode.js";
import type { ZodType } from "zod";

import { type AgentDefinition } from "@novel-master/core/model/agent";
import {  agentDefinitionSchema, promptsDocumentSchema  } from "../../src/internal/domain/model/agent/agent-definition.schema.js";
import { AppErrorOps } from "@novel-master/core/common";
import {  unwrap  } from "../helpers/result-unwrap.js";

/** decode / parseText 已改返回 Result（四期签名）：测试内统一解包——Ok 取 value，Err 抛 error（等价 `if (!r.ok) throw r.error`）。 */
function decode<T>(raw: unknown, schema: ZodType<T>): T {
    return unwrap(SerializationDecode.decode(raw, schema));
}

function parseText(source: string, format: Parameters<typeof SerializationParseText.parse>[1]): unknown {
    return unwrap(SerializationParseText.parse(source, format));
}

/** encode 已改返回 Result（五期门⑦ toWire 门禁）：测试内统一解包，同 decode 模式。 */
function encode<T>(value: T, schema: EncodableSchema<T>): unknown {
    return unwrap(SerializationEncode.encode(value, schema));
}

const TEST_SAVED_MODEL = "11111111-1111-4111-8111-111111111111";

describe("agent definition serialization", () => {
    it("round-trips YAML with persist + dynamic map", () => {
        const yaml = `
schemaVersion: 1
name: test
model: ${TEST_SAVED_MODEL}
prompts:
  system: hello
  persist:
    persona:
      type: text
      role: user
      content: 人设
  dynamic: {}
`;
        const def = decode(parseText(yaml, "yaml"), agentDefinitionSchema);
        assert.equal(def.name, "test");
        assert.equal(def.model, TEST_SAVED_MODEL);
        assert.equal(def.prompts.system, "hello");
        const out = SerializationStringifyText.stringify(encode(def, agentDefinitionSchema), "yaml");
        const again = decode(parseText(out, "yaml"), agentDefinitionSchema);
        assert.equal(again.prompts.persist[0]?.name, "persona");
    });

    it("L10: 存量 lifecycle 读入剥键，写出恒不含 lifecycle 键", () => {
        const def = decode(
            {
                schemaVersion: 1,
                name: "lc-agent",
                prompts: {
                    persist: {},
                    dynamic: {
                        kick: {
                            type: "text",
                            role: "user",
                            content: "继续",
                            lifecycle: "once",
                        },
                        ctx: { type: "text", role: "user", content: "{{$time}}" },
                    },
                },
            },
            agentDefinitionSchema,
        );
        // 读入：域对象无 lifecycle 键
        assert.equal("lifecycle" in (def.prompts.dynamic[0] as Record<string, unknown>), false);

        // 写出：wire 文档恒不含 lifecycle 键
        const doc = encode(def, agentDefinitionSchema) as {
            prompts?: { dynamic?: Record<string, Record<string, unknown>> };
        };
        assert.equal(doc.prompts?.dynamic?.kick?.lifecycle, undefined);
        assert.equal(doc.prompts?.dynamic?.ctx?.lifecycle, undefined);
        const yaml = SerializationStringifyText.stringify(encode(def, agentDefinitionSchema), "yaml");
        assert.doesNotMatch(yaml, /lifecycle/);

        const again = decode(parseText(yaml, "yaml"), agentDefinitionSchema);
        assert.equal(again.prompts.dynamic.length, 2);
        assert.equal(
            "lifecycle" in (again.prompts.dynamic[0] as Record<string, unknown>),
            false
        );
    });

    it("T-CA1a: prompts.customAttach 走 definitionToDocument → documentToDefinition 往返不丢字段", () => {
        const def = decode(
            {
                schemaVersion: 1,
                name: "ca",
                prompts: { persist: {}, dynamic: {}, customAttach: "笔记内容" },
            },
            agentDefinitionSchema,
        );
        assert.equal(def.prompts.customAttach, "笔记内容");
        const doc = encode(def, agentDefinitionSchema) as {
            prompts?: { customAttach?: string };
        };
        assert.equal(doc.prompts?.customAttach, "笔记内容");
        const again = decode(doc, agentDefinitionSchema);
        assert.equal(again.prompts.customAttach, "笔记内容");
    });

    it("T-CA1b: 缺省 customAttach 读回 undefined，且 definitionToDocument 不写出该 key", () => {
        // wire 层 refine 已禁止空串 / 纯空白，这里只验证缺省路径：
        const def = decode(
            {
                schemaVersion: 1,
                name: "ca-missing",
                prompts: { persist: {}, dynamic: {} },
            },
            agentDefinitionSchema,
        );
        assert.equal(def.prompts.customAttach, undefined);
        const doc = encode(def, agentDefinitionSchema) as {
            prompts?: { customAttach?: string };
        };
        assert.equal(
            doc.prompts?.customAttach,
            undefined,
            "缺省时不应该写出 customAttach key",
        );
        const again = decode(doc, agentDefinitionSchema);
        assert.equal(again.prompts.customAttach, undefined);
    });

    it("T-CA1c: promptsDocumentSchema 对未声明字段返回失败（.strict() 验证）", () => {
        const parsed = promptsDocumentSchema.safeParse({
            persist: {},
            dynamic: {},
            unknownExtraField: 1,
        });
        assert.equal(parsed.success, false);
    });

    it("T-C1: 废弃的 subagentCallable 字段被 strict schema 直接拒绝（不再 silent strip）", () => {
        // Step 3 删除 silent-strip preprocess 后，带 subagentCallable 的输入会被
        // strict schema 拒绝（未发布功能，无旧数据需兼容）。
        assert.throws(
            () =>
                decode(
                    {
                        schemaVersion: 1,
                        name: "legacy",
                        prompts: { persist: {}, dynamic: {} },
                        subagentCallable: true,
                    },
                    agentDefinitionSchema,
                ),
            (e: unknown) =>
                AppErrorOps.is(e, "CONFIG_DECODE_INVALID_SCHEMA") &&
                /subagentCallable/.test(e.message),
        );
    });

    it("T-M1: 显式 mode 字段走 definitionToDocument → documentToDefinition 往返不丢", () => {
        const def = decode(
            {
                schemaVersion: 1,
                name: "with-mode",
                mode: "subagent",
                prompts: { persist: {}, dynamic: {} },
            },
            agentDefinitionSchema,
        );
        assert.equal(def.mode, "subagent");
        const doc = encode(def, agentDefinitionSchema) as { mode?: string };
        assert.equal(doc.mode, "subagent");
        const again = decode(doc, agentDefinitionSchema);
        assert.equal(again.mode, "subagent");
    });

    it("T-M2: 缺省 mode 读回 undefined，且 definitionToDocument 不写出该 key", () => {
        const def = decode(
            {
                schemaVersion: 1,
                name: "no-mode",
                prompts: { persist: {}, dynamic: {} },
            },
            agentDefinitionSchema,
        );
        assert.equal(def.mode, undefined);
        const doc = encode(def, agentDefinitionSchema) as { mode?: string };
        assert.equal(doc.mode, undefined, "缺省时不应该写出 mode key");
        const again = decode(doc, agentDefinitionSchema);
        assert.equal(again.mode, undefined);
    });

    it("T-D1a: description 走 definitionToDocument → documentToDefinition 往返不丢字段", () => {
        const def = decode(
            {
                schemaVersion: 1,
                name: "with-desc",
                description: "专门负责查资料和事实核查。",
                prompts: { persist: {}, dynamic: {} },
            },
            agentDefinitionSchema,
        );
        assert.equal(def.description, "专门负责查资料和事实核查。");
        const doc = encode(def, agentDefinitionSchema) as {
            description?: string;
        };
        assert.equal(doc.description, "专门负责查资料和事实核查。");
        const again = decode(doc, agentDefinitionSchema);
        assert.equal(again.description, "专门负责查资料和事实核查。");
    });

    it("T-D1b: 缺省 description 读回 undefined，且 definitionToDocument 不写出该 key", () => {
        const def = decode(
            {
                schemaVersion: 1,
                name: "no-desc",
                prompts: { persist: {}, dynamic: {} },
            },
            agentDefinitionSchema,
        );
        assert.equal(def.description, undefined);
        const doc = encode(def, agentDefinitionSchema) as {
            description?: string;
        };
        assert.equal(
            doc.description,
            undefined,
            "缺省时不应该写出 description key",
        );
        const again = decode(doc, agentDefinitionSchema);
        assert.equal(again.description, undefined);
    });

    it("T-D1c: 仅空白的 description 在 encode 时被舍弃（不写出 key）", () => {
        // domain 层手动构造一个纯空白 description，验证 toWire 会舍弃。
        const def: AgentDefinition = {
            name: "ws-desc",
            description: "   \n\t  ",
            prompts: { persist: [], dynamic: [] },
        };
        const doc = encode(def, agentDefinitionSchema) as {
            description?: string;
        };
        assert.equal(doc.description, undefined);
    });

});
