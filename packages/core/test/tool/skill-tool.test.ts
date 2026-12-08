/**
 * skill 工具测试（变更点 30，T-SK3）：只剩 load 一个动作、参数只有技能名
 * （按展示名或身份 name，双名归一后走 seen 与读取）；管理页与智能体的
 * 技能读写改走通用文件工具（读写面见 skills-dual-name.test.ts）。
 */
import {  Result  } from "../../src/api/common/errors/either.js";
import type { Outcome } from "../../src/api/common/errors/outcome.js";
import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import {  AppError, AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";

import {  ToolRegistry  } from "../../src/internal/domain/component/tool/tool-registry.js";
import {  ToolRunner  } from "../../src/internal/domain/manager/tool/tool-runner.manager.js";
import {  BuiltinTools  } from "../../src/internal/domain/manager/tool/register-builtin-tools.manager.js";
import {  skillTool  } from "../../src/internal/domain/manager/tool/skill-tool.manager.js";
import {  SKILL_TOOL_NAME  } from "../../src/internal/domain/model/tool/tool.js";
import type { BuiltinToolContext } from "../../src/internal/domain/manager/tool/builtin-tool-context.manager.js";
import type {
    EffectiveSkill,
} from "../../src/internal/domain/component/effective-skills/effective-skills.js";
import type {
    SkillListItem,
    SkillService,
} from "../../src/api/service/skills/port/skill.port.js";

/** 构造 fake SkillService：实现 skill 工具（仅 load）用到的服务方法，按调用记录断言。 */
function fakeSkillService(overrides?: {
    readonly read?: (domain: unknown, name: string, path?: string, projectId?: string) => Promise<SkillListItem & { content: string }>;
    readonly list?: (scope: unknown) => Promise<unknown[]>;
}): SkillService & {
    readonly calls: { readonly method: string; readonly args: unknown[] }[];
} {
    const calls: { method: string; args: unknown[] }[] = [];
    // record 统一包在 override 外层：无论走默认实现还是 override，都记调用。
    const record = <A extends unknown[], R>(
        method: string,
        fn: (...args: A) => R,
    ) => {
        return (...args: A): R => {
            calls.push({ method, args });
            return fn(...args);
        };
    };
    // 错误通道迁移二期：readSkillFile 已改 `Result` 通道——override 仍写裸值，这里统一包成 Ok。
    const okv = async <T>(value: T) => Result.ok(value);
    // 错误通道迁移七期：listSkills 走 Outcome 通道——override 仍写裸值，统一包成 completed。
    const outcomev = async <T>(value: T): Promise<Outcome<T>> => ({ kind: "completed", value });
    const service = {
        readSkillFile: record(
            "readSkillFile",
            async (...args: Parameters<SkillService["readSkillFile"]>) =>
                okv(await (overrides?.read ?? (async () => ({
                    domain: "project",
                    name: "demo",
                    path: "SKILL.md",
                    content: "---\nname: demo\ndescription: 演示\n---\n正文",
                    version: 3,
                }) satisfies Promise<SkillListItem & { content: string }>))(...args)),
        ) as SkillService["readSkillFile"],
        writeSkillFile: record("writeSkillFile", async () => okv({ version: 5 })) as SkillService["writeSkillFile"],
        editSkillFile: record("editSkillFile", async () => okv({ version: 6, replacements: 1 })) as SkillService["editSkillFile"],
        effectiveSkills: record(
            "effectiveSkills",
            (async (...args: Parameters<SkillService["effectiveSkills"]>) =>
                okv([])) as SkillService["effectiveSkills"],
        ),
        listSkills: record(
            "listSkills",
            // 错误通道迁移七期：listSkills 走 Outcome 通道。
            (async (...args: Parameters<SkillService["listSkills"]>) =>
                outcomev(await (overrides?.list ?? (async () => []))(...args as never))) as SkillService["listSkills"],
        ),
        setDisabled: record("setDisabled", async () => undefined),
        deleteSkill: record("deleteSkill", async () => undefined),
    } as unknown as SkillService & {
        readonly calls: { readonly method: string; readonly args: unknown[] }[];
    };
    return Object.assign(service, { calls });
}

function skillToolCtx(
    service: SkillService,
    effective: readonly EffectiveSkill[] = [],
    referencedNames?: Set<string>,
): BuiltinToolContext {
    return {
        vfs: {} as never,
        projectId: "proj-1",
        sessionId: "sess-1",
        skills: { service, projectId: "proj-1", effective, ...(referencedNames != null ? { referencedNames } : {}) },
    };
}

function effectiveOf(partial: Partial<EffectiveSkill> & Pick<EffectiveSkill, "name">): EffectiveSkill {
    return {
        description: null,
        displayName: null,
        domain: "global",
        overridden: false,
        disabled: false,
        disabledByGlobal: false,
        valid: true,
        effective: true,
        ...partial,
    };
}

function makeRunner(): {
    readonly runner: ToolRunner<BuiltinToolContext>;
    readonly registry: ToolRegistry<BuiltinToolContext>;
} {
    const registry = new ToolRegistry<BuiltinToolContext>();
    BuiltinTools.register(registry);
    return { runner: new ToolRunner(registry), registry };
}

describe("skill 工具（只剩 load）", () => {
    it("BuiltinTools.register 注册 skill（共 11 个内置工具，含 mcp 占位）", () => {
        const { registry } = makeRunner();
        assert.ok(registry.list().includes(SKILL_TOOL_NAME));
        assert.equal(registry.list().length, 11);
    });

    it("T-SK3：inputSchema 无 action 字段（只收 name），read/write/edit/list 形态不再可表达", () => {
        const parsed = skillTool.inputSchema.safeParse({ name: "demo" });
        assert.ok(parsed.success);
        assert.deepEqual(parsed.data, { name: "demo" });
        // 旧五 action 形态即使传入也被 strip：action 不再是合法输入位
        const legacy = skillTool.inputSchema.safeParse({ action: "read", name: "demo", domain: "project" });
        assert.ok(legacy.success);
        assert.deepEqual(legacy.data, { name: "demo" });
        // description 不再含动作说明
        const desc = skillTool.description(skillToolCtx(fakeSkillService()));
        assert.ok(!desc.includes("action 说明"), "read/write/edit/list 动作说明应已删除");
    });

    it("load：读生效副本 SKILL.md 全文并附附属文件清单（过滤 SKILL.md）", async () => {
        const { runner } = makeRunner();
        const svc = fakeSkillService({
            read: async () => ({
                domain: "project",
                name: "demo",
                path: "SKILL.md",
                content: "技能正文",
                version: 3,
            }),
            list: async () => [
                {
                    name: "demo",
                    description: "演示",
                    domain: "project",
                    valid: true,
                    files: ["SKILL.md", "references/x.md", "assets/tpl.txt"],
                },
            ],
        });
        const out = unwrap(await runner.call(
            SKILL_TOOL_NAME,
            { name: "demo" },
            skillToolCtx(svc, [effectiveOf({ name: "demo" })]),
        ));
        const parsed = out as {
            action: string;
            domain: string;
            content: string;
            files: string[];
            truncated: boolean;
            version: number;
        };
        assert.equal(parsed.action, "load");
        assert.equal(parsed.domain, "project");
        assert.equal(parsed.content, "技能正文");
        assert.deepEqual(parsed.files, ["references/x.md", "assets/tpl.txt"]);
        assert.equal(parsed.truncated, false);
        assert.equal(parsed.version, 3);
        // read 走缺省域（undefined 由服务层解析生效副本）
        const readCall = svc.calls.find((c) => c.method === "readSkillFile");
        assert.deepEqual(readCall?.args.slice(0, 3), [undefined, "demo", undefined]);
    });

    it("load 双名：展示名命中先归一到身份 name 再读取（变更点 30）", async () => {
        const { runner } = makeRunner();
        const svc = fakeSkillService({
            read: async (_domain, name) => ({
                domain: "project",
                name,
                path: "SKILL.md",
                content: "正文",
                version: 1,
            }),
        });
        const out = unwrap(await runner.call(
            SKILL_TOOL_NAME,
            { name: "写作助手" },
            skillToolCtx(svc, [effectiveOf({ name: "skill-8f3a2c", displayName: "写作助手" })]),
        ));
        assert.equal((out as { name: string }).name, "skill-8f3a2c", "输出按身份 name 呈现");
        const readCall = svc.calls.find((c) => c.method === "readSkillFile");
        assert.equal(readCall?.args[1], "skill-8f3a2c", "读取用归一后的身份 name");
    });

    it("load 双名：seen（referencedNames）存归一后的 name——展示名引用同样命中短提示", async () => {
        const { runner } = makeRunner();
        const svc = fakeSkillService({
            read: async (_domain, name) => ({
                domain: "global",
                name,
                path: "SKILL.md",
                content: "很长的正文",
                version: 4,
            }),
        });
        const referenced = new Set(["demo"]);
        const out = unwrap(await runner.call(
            SKILL_TOOL_NAME,
            { name: "演示技能" },
            skillToolCtx(svc, [effectiveOf({ name: "demo", displayName: "演示技能" })], referenced),
        ));
        const parsed = out as {
            content: string;
            files: string[];
            alreadyReferenced?: boolean;
            name: string;
        };
        assert.equal(parsed.alreadyReferenced, true);
        assert.ok(parsed.content.includes("已在"));
        assert.deepEqual(parsed.files, []);
        assert.equal(parsed.name, "demo");
    });

    it("load：未命中统一报「技能不存在」（不区分名字非法与不存在）", async () => {
        const { runner } = makeRunner();
        await rejectsErr(
            () => runner.call(SKILL_TOOL_NAME, { name: "no-such" }, skillToolCtx(fakeSkillService())),
            (e: unknown) => AppErrorOps.is(e, "SKILL_NOT_FOUND"),
        );
    });

    it("load：name 缺失报 INVALID_ARGUMENT", async () => {
        const { runner } = makeRunner();
        await rejectsErr(
            () =>
                runner.call(
                    SKILL_TOOL_NAME,
                    { name: "" },
                    skillToolCtx(fakeSkillService()),
                ),
            (e: unknown) => AppErrorOps.is(e, "TOOL_INVALID_ARGUMENT"),
        );
    });

    it("ctx.skills 缺失时 run 报 FAILED（照 task 未装配先例）", async () => {
        const { runner } = makeRunner();
        await rejectsErr(
            () =>
                runner.call(
                    SKILL_TOOL_NAME,
                    { name: "demo" },
                    {
                        vfs: {} as never,
                        projectId: "p",
                        sessionId: "s",
                    },
                ),
            (e) => AppErrorOps.is(e, "TOOL_FAILED"),
        );
    });

    it("description lambda：可用技能清单带展示名（缺省回落 name），仅 effective 条目", () => {
        const desc = skillTool.description(
            skillToolCtx(fakeSkillService(), [
                effectiveOf({ name: "novel-outline", displayName: "大纲助手", description: "大纲生成技巧" }),
                effectiveOf({ name: "plain-skill", description: "无展示名" }),
                effectiveOf({ name: "disabled-one", description: "被禁用", disabled: true, effective: false }),
            ]),
        );
        assert.match(desc, /- 大纲助手（novel-outline）：大纲生成技巧/);
        assert.match(desc, /- plain-skill：无展示名/);
        assert.ok(!desc.includes("disabled-one"), "禁用技能不应进 description");
        assert.match(desc, /meta\/skills\//, "description 指向通用文件工具的技能目录");
    });

    it("description lambda：ctx.skills 缺失时显示「暂无可用技能」", () => {
        const desc = skillTool.description({
            vfs: {} as never,
            projectId: "p",
            sessionId: "s",
        });
        assert.match(desc, /（暂无可用技能）/);
    });
});

