/**
 * skill 工具测试（变更点 30，T-SK3）：只剩 load 一个动作、参数只有技能名
 * （按展示名或身份 name，双名归一后走 seen 与读取）；管理页与智能体的
 * 技能读写改走通用文件工具（读写面见 skills-dual-name.test.ts）。
 */
import {  Result  } from "../../src/api/common/errors/result.js";
import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";

import { mountToolRegistry } from "../helpers/split-tool-registry.js";
import {  ToolRunner  } from "../../src/internal/domain/manager/tool/core/tool-runner.manager.js";
import {  BuiltinTools  } from "../../src/internal/domain/manager/tool/core/register-builtin-tools.manager.js";
import {  skillTool  } from "../../src/internal/domain/manager/tool/skill/skill-tool.manager.js";
import { JsonSchemaValidator } from "../../src/internal/domain/component/tool/json-schema-validator.js";
import { SKILL_TOOL_NAME } from "@/internal/domain/model/tool/tool.js";
import type { BuiltinToolContext } from "@/internal/domain/model/tool/tool-context.js";
import type {
    Skill,
    SkillLocationFilter,
} from "../../src/api/model/skills/skill.js";

/** load 输出与清单条目共用的技能快照形状（实体子类字段，测试用 plain 对象承载）。 */
type SkillLike = Pick<Skill, "name" | "domain" | "projectId" | "version" | "source"> &
    Partial<Pick<Skill, "displayName" | "description" | "disabled" | "valid" | "effective" | "overridden">>;

/** 构造 fake SkillService：只实现 load 用到的 queryByLocation，按调用记录断言。 */
function fakeSkillService(overrides?: {
    readonly read?: (location: SkillLocationFilter) => Promise<SkillLike>;
}): Skill & {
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
    const service = {
        // 错误通道迁移二期：queryByLocation 走 Result 通道——override 仍写裸值，这里统一包成 Ok。
        queryByLocation: record(
            "queryByLocation",
            async (location: SkillLocationFilter) =>
                Result.ok([await (overrides?.read ?? (async (): Promise<SkillLike> => ({
                    domain: "project",
                    name: location.name ?? "demo",
                    projectId: location.projectId ?? null,
                    version: 3,
                    source: "---\nname: demo\ndescription: 演示\n---\n正文",
                })))(location)]),
        ),
    } as unknown as Skill & {
        readonly calls: { readonly method: string; readonly args: unknown[] }[];
    };
    return Object.assign(service, { calls });
}

function skillToolCtx(
    service: unknown,
    effective: readonly SkillLike[] = [],
    referencedNames?: Set<string>,
): BuiltinToolContext {
    return {
        vfs: {} as never,
        projectId: "proj-1",
        sessionId: "sess-1",
        skills: { service, projectId: "proj-1", effective, ...(referencedNames != null ? { referencedNames } : {}) },
    } as unknown as BuiltinToolContext;
}

function effectiveOf(partial: Partial<SkillLike> & Pick<SkillLike, "name">): SkillLike {
    return {
        description: null,
        displayName: null,
        domain: "global",
        projectId: null,
        overridden: false,
        disabled: false,
        valid: true,
        effective: true,
        ...partial,
    };
}

function makeRunner(): { readonly runner: ToolRunner<BuiltinToolContext>; readonly registry: ReturnType<typeof mountToolRegistry> } {
    const registry = mountToolRegistry();
    BuiltinTools.ensure();
    return { runner: new ToolRunner(), registry };
}

describe("skill 工具（只剩 load）", () => {
    it("BuiltinTools.ensure 注册 skill（共 11 个内置工具，含 mcp 占位）", () => {
        const { registry } = makeRunner();
        assert.ok(registry.list().includes(SKILL_TOOL_NAME));
        assert.equal(registry.list().length, 11);
    });

    it("T-SK3：inputSchema 只声明 name 一个入参位，read/write/edit/list 形态不再可表达", () => {
        const parsed = JsonSchemaValidator.validate(skillTool.inputSchema, { name: "demo" });
        assert.ok(parsed.ok);
        // 旧五 action 形态不再被声明：多带的字段既不校验也不拦（run 只读 name）。
        assert.ok(JsonSchemaValidator.validate(skillTool.inputSchema, { action: "read", name: "demo", domain: "project" }).ok);
        assert.ok(!JsonSchemaValidator.validate(skillTool.inputSchema, { action: "read" }).ok);
        assert.deepEqual(Object.keys((skillTool.inputSchema as { properties: object }).properties), ["name"]);
        // description 不再含动作说明
        const desc = skillTool.description(skillToolCtx(fakeSkillService()));
        assert.ok(!desc.includes("action 说明"), "read/write/edit/list 动作说明应已删除");
    });

    it("load：按命中域定位读生效副本 SKILL.md 全文", async () => {
        const { runner } = makeRunner();
        const svc = fakeSkillService({
            read: async (location) => ({
                domain: location.domain,
                name: location.name ?? "demo",
                projectId: location.projectId ?? null,
                version: "v-3",
                source: "技能正文",
            }),
        });
        const out = unwrap(await runner.call(SKILL_TOOL_NAME,
            { name: "demo" },
            skillToolCtx(svc, [effectiveOf({ name: "demo", domain: "project", projectId: "proj-1" })]),
        ));
        const parsed = out as {
            action: string;
            domain: string;
            content: string;
            truncated: boolean;
            version: number;
        };
        assert.equal(parsed.action, "load");
        assert.equal(parsed.domain, "project");
        assert.equal(parsed.content, "技能正文");
        assert.equal(parsed.truncated, false);
        assert.equal(parsed.version, "v-3");
        // 读取按命中域定位：project 条目带 projectId
        const readCall = svc.calls.find((c) => c.method === "queryByLocation");
        assert.deepEqual(readCall?.args[0], { domain: "project", projectId: "proj-1", name: "demo" });
    });

    it("load 双名：展示名命中先归一到身份 name 再读取（变更点 30）", async () => {
        const { runner } = makeRunner();
        const svc = fakeSkillService({
            read: async (location) => ({
                domain: location.domain,
                name: location.name ?? "demo",
                projectId: location.projectId ?? null,
                version: "v-1",
                source: "正文",
            }),
        });
        const out = unwrap(await runner.call(SKILL_TOOL_NAME,
            { name: "写作助手" },
            skillToolCtx(svc, [effectiveOf({ name: "skill-8f3a2c", displayName: "写作助手" })]),
        ));
        assert.equal((out as { name: string }).name, "skill-8f3a2c", "输出按身份 name 呈现");
        const readCall = svc.calls.find((c) => c.method === "queryByLocation");
        assert.equal((readCall?.args[0] as SkillLocationFilter).name, "skill-8f3a2c", "读取用归一后的身份 name");
    });

    it("load 双名：seen（referencedNames）存归一后的 name——展示名引用同样命中短提示", async () => {
        const { runner } = makeRunner();
        const svc = fakeSkillService({
            read: async (location) => ({
                domain: location.domain,
                name: location.name ?? "demo",
                projectId: location.projectId ?? null,
                version: "v-4",
                source: "很长的正文",
            }),
        });
        const referenced = new Set(["demo"]);
        const out = unwrap(await runner.call(SKILL_TOOL_NAME,
            { name: "演示技能" },
            skillToolCtx(svc, [effectiveOf({ name: "demo", displayName: "演示技能" })], referenced),
        ));
        const parsed = out as {
            content: string;
            alreadyReferenced?: boolean;
            name: string;
        };
        assert.equal(parsed.alreadyReferenced, true);
        assert.ok(parsed.content.includes("已在") || parsed.content.includes("无需重复装载"));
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
                runner.call(SKILL_TOOL_NAME,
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
                runner.call(SKILL_TOOL_NAME,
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
        } as unknown as BuiltinToolContext);
        assert.match(desc, /（暂无可用技能）/);
    });
});