import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix } from "../helpers/novel-master-fixture.js";
import { freshCore } from "../helpers/fresh-core.js";
import { unwrap } from "../helpers/result-unwrap.js";
import { userMessage } from "../helpers/user-message.js";
import { agentDefinitionSchema } from "../../src/api/model/agent/agent-definition.schema.js";
import { AgentPromptLayoutValidator } from "../../src/api/model/agent/agent-prompt-layout.validator.js";
import { AgentPromptLayoutNormalize } from "../../src/api/model/agent/normalize-agent-prompt-layout.js";
import type { AgentDefinition } from "../../src/api/model/agent/agent-definition.js";
import { Session } from "../../src/api/model/session/session.js";
import type { PromptRenderContext } from "../../src/api/model/prompt/prompt-render-context.js";

novelMasterTestFixture();

/** 两块合规的常驻区：user 起头、assistant 收尾。 */
const PERSIST_MAP = {
    greet: { type: "text", role: "user", content: "请准备开始。" },
    ready: { type: "text", role: "assistant", content: "准备完毕。" },
} as const;

/** 两块合规的动态区：assistant 起头、user 收尾。 */
const DYNAMIC_MAP = {
    focus_begin: { type: "text", role: "assistant", content: "收到。" },
    focus: { type: "text", role: "user", content: "{{$time}} 只处理当前章节。" },
} as const;

function definition(prompts: AgentDefinition["prompts"]): AgentDefinition {
    return { name: `agent-${testIsolationSuffix()}`, prompts };
}

describe("提示词布局没有区域开关：有内容就拼", () => {
    it("线上文档里不再有开关键：带 persistEnabled / skillsEnabled 的旧写法被忽略，块照常保留", () => {
        const base = { schemaVersion: 1, name: "legacy", prompts: { persist: PERSIST_MAP } };

        const plain = agentDefinitionSchema.decode(base);
        assert.equal(plain.ok, true);
        assert.equal(plain.ok && plain.value.prompts.persist.length, 2);

        for (const key of ["persistEnabled", "dynamicEnabled", "skillsEnabled"]) {
            const legacy = agentDefinitionSchema.decode({ ...base, prompts: { ...base.prompts, [key]: true } });
            assert.equal(legacy.ok, true, key);
            assert.equal(legacy.ok && legacy.value.prompts.persist.length, 2, key);
            assert.equal("persistEnabled" in (legacy.ok ? legacy.value.prompts : {}), false, key);
        }
    });

    it("校验：常驻区有块就查——不需要开关，两块都保留；收尾不是 assistant 才报错", () => {
        const ok = AgentPromptLayoutValidator.validateFromMaps(PERSIST_MAP, {});
        assert.equal(ok.ok, true);
        assert.deepEqual(ok.ok && ok.value.persist.map((block) => block.name), ["greet", "ready"]);
        assert.equal(ok.ok && "persistEnabled" in ok.value, false);

        const badTail = AgentPromptLayoutValidator.validateFromMaps({ greet: PERSIST_MAP.greet }, {});
        assert.equal(badTail.ok, false);
        assert.equal(!badTail.ok && badTail.error.key, "PROMPT_INVALID_LAYOUT");
    });

    it("校验：动态区为空就通过，有块则至少两块且首尾角色固定", () => {
        assert.equal(AgentPromptLayoutValidator.validateFromMaps(PERSIST_MAP, {}).ok, true);
        assert.equal(AgentPromptLayoutValidator.validateFromMaps({}, DYNAMIC_MAP).ok, true);

        const one = AgentPromptLayoutValidator.validateFromMaps({}, { focus: DYNAMIC_MAP.focus });
        assert.equal(one.ok, false);
    });

    it("归一化只回吐内容字段：开关键不存在，块原样保留", () => {
        const validated = unwrap(AgentPromptLayoutValidator.validateFromMaps(PERSIST_MAP, DYNAMIC_MAP, "你是助手。"));
        const normalized = AgentPromptLayoutNormalize.normalizeDomain(validated);

        assert.deepEqual(Object.keys(normalized).sort(), ["dynamic", "persist", "system"]);
        assert.equal(normalized.persist.length, 2);
        assert.equal(normalized.dynamic.length, 2);
    });

    it("工具名单：不再因为布局摘 skill；要关就在 tools.deny 里写", async () => {
        const names = async (def: AgentDefinition): Promise<ReadonlySet<string>> => {
            const turnToolManager = freshCore(getNovelMasterTestContext().conn).get("turnToolManager");
            const session = new Session("project-tool-names", null, null, "agent-tool-names");
            const resolved = unwrap(await turnToolManager.queryTurnTools(session, def));
            return new Set(resolved.map((tool) => tool.name));
        };
        const open = await names(definition({ persist: [], dynamic: [] }));
        assert.equal(open.has("skill"), true);

        const denied = await names({ ...definition({ persist: [], dynamic: [] }), tools: { deny: ["skill"] } });
        assert.equal(denied.has("skill"), false);
        assert.equal(denied.has("read"), true);
    });

    it("工具名单：子运行不留 task，与定义模式无关（all 与缺省模式的定义也能被派生）", async () => {
        const names = async (def: AgentDefinition, isChild: boolean): Promise<ReadonlySet<string>> => {
            const turnToolManager = freshCore(getNovelMasterTestContext().conn).get("turnToolManager");
            const session = new Session("project-tool-names", null, isChild ? "parent-session" : null, "agent-tool-names");
            const resolved = unwrap(await turnToolManager.queryTurnTools(session, def));
            return new Set(resolved.map((tool) => tool.name));
        };
        const base = { persist: [], dynamic: [] };
        assert.equal((await names(definition(base), false)).has("task"), true);
        assert.equal((await names({ ...definition(base), mode: "all" }, true)).has("task"), false);
        assert.equal((await names(definition(base), true)).has("task"), false);
        assert.equal((await names({ ...definition(base), mode: "subagent" }, false)).has("task"), true);
    });

    it("渲染：常驻块一律拼进去；动态块只在回合第一步拼；空数组不产生消息", async () => {
        const core = freshCore(getNovelMasterTestContext().conn);
        const layout = unwrap(AgentPromptLayoutValidator.validateFromMaps(PERSIST_MAP, DYNAMIC_MAP, "你是助手。"));
        const ctx: PromptRenderContext = { workplaceDisplay: "", messages: [userMessage("hi")] };

        const step0 = unwrap(await core.get("promptBuilder").llmInput(layout, ctx));
        const step1 = unwrap(await core.get("promptBuilder").llmInput(layout, ctx, { agentStepIndex: 1 }));
        const idsOf = (input: typeof step0) => input.messages.map((message) => message.id);
        assert.deepEqual(idsOf(step0), ["prompt:greet", "prompt:ready", ctx.messages[0]!.id, "prompt:focus_begin", "prompt:focus"]);
        assert.deepEqual(idsOf(step1), ["prompt:greet", "prompt:ready", ctx.messages[0]!.id]);
        assert.equal(step0.system, "你是助手。");

        const empty = unwrap(AgentPromptLayoutValidator.validateFromMaps({}, {}));
        assert.deepEqual(unwrap(await core.get("promptBuilder").llmInput(empty, ctx)).messages.map((message) => message.id), [ctx.messages[0]!.id]);
        assert.deepEqual(core.get("promptBuilder").zones(empty), { persistCount: 0, dynamicCount: 0 });
        assert.deepEqual(core.get("promptBuilder").zones(layout), { persistCount: 2, dynamicCount: 2 });
    });
});

describe("常驻工作区是纯开关：没有助手确认语", () => {
    const WORKPLACE_DISPLAY = "<system-load name=\"workplace\">\n第一章 正文\n</system-load>";

    it("线上文档：workplace 是布尔开关；老版本写的确认语（非空字符串）算开，内容丢弃", () => {
        const base = { schemaVersion: 1, name: "wp", prompts: {} };

        const on = agentDefinitionSchema.decode({ ...base, prompts: { workplace: true } });
        assert.equal(on.ok, true);
        assert.equal(on.ok && on.value.prompts.workplace, true);

        const off = agentDefinitionSchema.decode({ ...base, prompts: { workplace: false } });
        assert.equal(off.ok, true);
        assert.equal(off.ok && off.value.prompts.workplace, undefined);

        const legacy = agentDefinitionSchema.decode({ ...base, prompts: { workplace: "我看到工作区了" } });
        assert.equal(legacy.ok, true);
        assert.equal(legacy.ok && legacy.value.prompts.workplace, true);
        assert.equal(agentDefinitionSchema.decode({ ...base, prompts: { workplace: 1 } }).ok, false);
    });

    it("渲染：开启后只注入一条 user 工作区消息，后面直接接可见消息，没有合成的 assistant 回复", async () => {
        const core = freshCore(getNovelMasterTestContext().conn);
        const layout = unwrap(AgentPromptLayoutValidator.validateFromMaps({}, {}, "你是助手。", { workplace: true }));
        assert.equal(layout.workplace, true);
        const ctx: PromptRenderContext = { workplaceDisplay: WORKPLACE_DISPLAY, messages: [userMessage("开始写第二章")] };

        const input = unwrap(await core.get("promptBuilder").llmInput(layout, ctx));
        assert.deepEqual(input.messages.map((message) => [message.id, message.role]), [["prompt:workplace", "user"], [ctx.messages[0]!.id, "user"]]);
        assert.equal(input.messages[0]!.id, "prompt:workplace");
        assert.deepEqual(input.messages[0]!.content.map((block) => (block.type === "text" ? block.text : block.type)), [WORKPLACE_DISPLAY]);

        const segments = unwrap(await core.get("promptBuilder").assemble(layout, ctx));
        assert.deepEqual(segments.map((segment) => [segment.id, segment.role]), [["system", "system"], ["prompt-workplace", "user"], [`chat-${ctx.messages[0]!.id}-0`, "user"]]);
        assert.deepEqual(core.get("promptBuilder").zones(layout, { workplaceDisplay: WORKPLACE_DISPLAY }), { persistCount: 1, dynamicCount: 0 });
    });

    it("渲染：开关关着、或工作区展示为空，都不注入", async () => {
        const core = freshCore(getNovelMasterTestContext().conn);
        const on = unwrap(AgentPromptLayoutValidator.validateFromMaps({}, {}, undefined, { workplace: true }));
        const off = unwrap(AgentPromptLayoutValidator.validateFromMaps({}, {}));
        const ctx: PromptRenderContext = { workplaceDisplay: WORKPLACE_DISPLAY, messages: [userMessage("hi")] };

        assert.deepEqual(unwrap(await core.get("promptBuilder").llmInput(off, ctx)).messages.map((message) => message.id), [ctx.messages[0]!.id]);
        assert.deepEqual(unwrap(await core.get("promptBuilder").llmInput(on, { ...ctx, workplaceDisplay: "  " })).messages.map((message) => message.id), [ctx.messages[0]!.id]);
        assert.deepEqual(core.get("promptBuilder").zones(on), { persistCount: 1, dynamicCount: 0 });
    });

    it("归一化原样保留开关", () => {
        const on = AgentPromptLayoutNormalize.normalizeDomain(unwrap(AgentPromptLayoutValidator.validateFromMaps({}, {}, undefined, { workplace: true })));
        const off = AgentPromptLayoutNormalize.normalizeDomain(unwrap(AgentPromptLayoutValidator.validateFromMaps({}, {})));
        assert.equal(on.workplace, true);
        assert.equal("workplace" in off, false);
    });
});
