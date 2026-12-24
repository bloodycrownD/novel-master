import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
import { freshCore, getInternalRow } from "../helpers/fresh-core.js";
/**
 * T-SK12（hydrate 侧）：skillAttach 附件 hydrate 与 seen 去重（镜像 T-PD2/T-PD3 写法）。
 * 首次全文 / alreadyReferenced 短标记 / skill: 命名空间与路径 seen 隔离 /
 * 不存在技能名提示行且不写 seen（自愈）/ 无效与禁用技能仍附原文 /
 * 置位压缩重置随可见窗口继承 / skills 未接线原样带过 /
 * seen 共享方向 B：assistant 已 load 过的技能，后续 $ 引用走短标记。
 */
import {  Result  } from "../../src/api/common/errors/result.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TextBlocks } from "@novel-master/core/model/message";
import {  MessageBodyText  } from "../../src/internal/domain/component/message/message-body-text-formatter.js";
import {  ATTACH_PROMPT_CHAR_BUDGET  } from "../../src/internal/domain/component/chat/attachment/attachment-budget.tracker.js";
import {  PromptAssembler  } from "../../src/internal/domain/manager/chat/prompt-assembler.manager.js";
import type { ChatMessageData } from "../../src/api/model/message/message.js";
import type { MessageAttachment } from "../../src/api/model/message/message-attachment.schema.js";
import type {
    EffectiveSkill,
} from "../../src/api/model/skills/effective-skill.js";
import type {
    SkillFileContent,
    SkillService,
} from "../../src/api/service/skills/port/skill.port.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
/** di 测试改道（对象装配方案「测试」节）：装一代登记表把 conn 绑进 CoreContainer，再取内部行 sessionKkv——与原 createSessionKkvService(conn) 同形（每次调用一代新实例）。 */
function testSessionKkv(conn: TdbcConnection) {
    freshCore(conn);
    return getInternalRow("sessionKkv");
}

// di 测试改道（对象装配方案「测试」节）：PromptAssembler 补成类登记内部行 promptAssembler，静态调用改取行后调实例方法（取件口需已装一代，模块级装一代空 conn 占位）。
freshCore({} as TdbcConnection);
const promptAssembler: PromptAssembler = getInternalRow("promptAssembler");

novelMasterTestFixture();

function userMsg(
    text: string,
    options?: {
        readonly attachments?: readonly MessageAttachment[];
        readonly id?: string;
        readonly sessionId?: string;
    },
): ChatMessageData {
    return {
        id: options?.id ?? "u1",
        sessionId: options?.sessionId ?? "s1",
        seq: 1,
        role: "user",
        content: new TextBlocks(text),
        provider: null,
        raw: null,
        createdAtMs: 0,
        hidden: false,
        ...(options?.attachments != null
            ? { attachments: options.attachments }
            : {}),
    };
}

function skillAttach(name: string): MessageAttachment {
    return {
        name,
        source: "attach",
        type: "text",
        content: null,
        skillName: name,
        action: "skillAttach",
    };
}

/** 可见历史里的 assistant 消息（带 skill 工具 tool_use 块，方向 B 扫描用）。 */
function assistantSkillLoadMsg(
    action: string,
    skillName: string,
    id = "a1",
): ChatMessageData {
    return {
        id,
        sessionId: "s1",
        seq: 2,
        role: "assistant",
        content: {
            blocks: [
                {
                    type: "tool_use",
                    id: "tu1",
                    name: "skill",
                    input: { action, name: skillName },
                },
            ],
        },
        provider: null,
        raw: null,
        createdAtMs: 0,
        hidden: false,
    };
}

const SKILL_MD = "---\nname: demo\ndescription: 演示\n---\n# 演示技能\n正文内容";

/** fake SkillService：只实现 skillAttach hydrate 用到的两个方法，状态可变供自愈用例。 */
function fakeSkillService(state: {
    /** 字符串 = 仅 name（displayName 缺省 null）；对象 = 双名条目（变更点 30 用例用）。 */
    names: (string | { readonly name: string; readonly displayName: string })[];
    content?: string;
    readError?: boolean;
}): SkillService & { readonly state: typeof state } {
    const service = {
        // 错误通道迁移四期：effectiveSkills 走 Result 通道。
        effectiveSkills: async (): Promise<SkillService["effectiveSkills"] extends (...args: never[]) => Promise<infer R> ? R : never> =>
            Result.ok(state.names.map((entry) => ({
                name: typeof entry === "string" ? entry : entry.name,
                displayName: typeof entry === "string" ? null : entry.displayName,
                description: null,
                domain: "project",
                overridden: false,
                disabled: false,
                valid: true,
                effective: true,
            })) as never),
        // 错误通道迁移二期：readSkillFile 走 Result 通道——fake 在这里统一包 Ok。
        readSkillFile: async (): Promise<SkillService["readSkillFile"] extends (...args: never[]) => Promise<infer R> ? R : never> => {
            if (state.readError) {
                throw new Error("skill file gone");
            }
            return Result.ok({
                domain: "project",
                name: "demo",
                path: "SKILL.md",
                content: state.content ?? SKILL_MD,
                version: 1,
            }) as never;
        },
    } as unknown as SkillService;
    return Object.assign(service, { state });
}

describe("promptAssembler skillAttach (T-SK12)", () => {
    it("首次出现：读生效副本 SKILL.md 全文附 skillAttach；正文 token 原样保留", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const sk = testSessionKkv(ctx.conn);
        const skills = fakeSkillService({ names: ["demo"] });

        const prepared = unwrap(await promptAssembler.prepare(
            [userMsg("用 $demo 改一下", { sessionId: session.id, attachments: [skillAttach("demo")] })],
            {
                sessionId: session.id,
                sessionKkv: sk,
                vfs: ctx.sessionVfs(project.id, session.id),
                skills,
                projectId: project.id,
            },
        ));
        const body = MessageBodyText.fromBlocks(prepared[0]!.content.blocks);
        assert.match(body, /<action name="skillAttach">/);
        assert.match(body, /"name": "demo"/);
        // SKILL.md 全文（含 front matter 原样）
        assert.match(body, /---\\nname: demo/);
        assert.match(body, /# 演示技能/);
        // 正文 token 不剥离
        assert.match(body, /<user-input>\n用 \$demo 改一下\n<\/user-input>/);
    });

    it("第二条可见消息同技能 → alreadyReferenced 短标记，无全文（镜像 T-PD2）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const sk = testSessionKkv(ctx.conn);
        const skills = fakeSkillService({ names: ["demo"] });

        const prepared = unwrap(await promptAssembler.prepare(
            [
                userMsg("m1", { id: "u1", sessionId: session.id, attachments: [skillAttach("demo")] }),
                userMsg("m2", { id: "u2", sessionId: session.id, attachments: [skillAttach("demo")] }),
            ],
            {
                sessionId: session.id,
                sessionKkv: sk,
                vfs: ctx.sessionVfs(project.id, session.id),
                skills,
                projectId: project.id,
            },
        ));
        const body2 = MessageBodyText.fromBlocks(prepared[1]!.content.blocks);
        assert.match(body2, /<action name="skillAttach">/);
        assert.match(body2, /"alreadyReferenced": true/);
        assert.equal(body2.includes("# 演示技能"), false);
        assert.equal(body2.includes('"content"'), false);
    });

    it("不存在技能名：一行提示而非全文，且不写 seen（同轮再引仍是提示行，非 alreadyReferenced）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const sk = testSessionKkv(ctx.conn);
        const skills = fakeSkillService({ names: ["other"] });

        const prepared = unwrap(await promptAssembler.prepare(
            [
                userMsg("m1", { id: "u1", sessionId: session.id, attachments: [skillAttach("ghost")] }),
                userMsg("m2", { id: "u2", sessionId: session.id, attachments: [skillAttach("ghost")] }),
            ],
            {
                sessionId: session.id,
                sessionKkv: sk,
                vfs: ctx.sessionVfs(project.id, session.id),
                skills,
                projectId: project.id,
            },
        ));
        for (const m of prepared) {
            const body = MessageBodyText.fromBlocks(m!.content.blocks);
            assert.match(body, /<action name="skillAttach">/);
            assert.match(body, /"missing": true/);
            assert.match(body, /技能不存在或已删除/);
            assert.equal(body.includes('"alreadyReferenced"'), false);
        }
    });

    it("双名归一（变更点 30 / A-4）：$ 展示名引用命中后 skillName 回写为身份 name，seen 以 name 去重", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const sk = testSessionKkv(ctx.conn);
        // 迁移后形态：name=skill-abc123（随机身份名）、displayName=翻译（原中文名）。
        // 回写被拆则 agent-runner 的 referencedNames 回填（吃 attachment.skillName）
        // 存展示名，与 load 侧 seen（存 name）不同键——同一技能会被双注入。
        const skills = fakeSkillService({ names: [{ name: "skill-abc123", displayName: "翻译" }] });

        const prepared = unwrap(await promptAssembler.prepare(
            [
                userMsg("用 $翻译 改一下", { id: "u1", sessionId: session.id, attachments: [skillAttach("翻译")] }),
                userMsg("再看看", { id: "u2", sessionId: session.id, attachments: [skillAttach("翻译")] }),
            ],
            {
                sessionId: session.id,
                sessionKkv: sk,
                vfs: ctx.sessionVfs(project.id, session.id),
                skills,
                projectId: project.id,
            },
        ));
        const first = prepared[0]!;
        // 附件字段回写为身份 name（agent-runner referencedNames 回填的数据源）
        assert.equal(first.attachments?.[0]?.skillName, "skill-abc123");
        const body1 = MessageBodyText.fromBlocks(first.content.blocks);
        assert.match(body1, /"name": "skill-abc123"/);
        assert.match(body1, /# 演示技能/);
        assert.equal(body1.includes("ambiguousDisplayName"), false, "唯一展示名命中不标注歧义");
        // 第二条消息：seen 以 name 为键 → alreadyReferenced 短标记；附件 skillName 同样归一
        const second = prepared[1]!;
        assert.equal(second.attachments?.[0]?.skillName, "skill-abc123");
        const body2 = MessageBodyText.fromBlocks(second.content.blocks);
        assert.match(body2, /"alreadyReferenced": true/);
        assert.equal(body2.includes("# 演示技能"), false);
    });

    it("展示名重名（§3.4）：按 name 兜底取清单第一个并附全文，XML 注入 ambiguousDisplayName 标注歧义", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const sk = testSessionKkv(ctx.conn);
        const skills = fakeSkillService({
            names: [{ name: "skill-a", displayName: "翻译" }, { name: "skill-b", displayName: "翻译" }],
        });

        const prepared = unwrap(await promptAssembler.prepare(
            [userMsg("用 $翻译", { sessionId: session.id, attachments: [skillAttach("翻译")] })],
            {
                sessionId: session.id,
                sessionKkv: sk,
                vfs: ctx.sessionVfs(project.id, session.id),
                skills,
                projectId: project.id,
            },
        ));
        const att = prepared[0]!.attachments?.[0];
        assert.equal(att?.skillName, "skill-a", "重名展示名按清单序兜底取第一个，skillName 归一到其 name");
        const body = MessageBodyText.fromBlocks(prepared[0]!.content.blocks);
        assert.match(body, /"name": "skill-a"/);
        assert.match(body, /"ambiguousDisplayName": "翻译"/, "重名命中必须注入 ambiguousDisplayName 标注歧义");
        assert.match(body, /# 演示技能/);
    });

    it("自愈：上轮不存在（不写 seen），技能创建后再次引用重新附全文", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const sk = testSessionKkv(ctx.conn);
        const skills = fakeSkillService({ names: [] });

        const runtimeBase = {
            sessionId: session.id,
            sessionKkv: sk,
            vfs: ctx.sessionVfs(project.id, session.id),
            skills,
            projectId: project.id,
        };
        const before = unwrap(await promptAssembler.prepare(
            [userMsg("m1", { sessionId: session.id, attachments: [skillAttach("demo")] })],
            runtimeBase,
        ));
        assert.match(MessageBodyText.fromBlocks(before[0]!.content.blocks), /技能不存在或已删除/);

        // 技能被创建：同一条消息再次 prepare → 重新附全文（seen 不残留）
        skills.state.names.push("demo");
        const after = unwrap(await promptAssembler.prepare(
            [userMsg("m1", { sessionId: session.id, attachments: [skillAttach("demo")] })],
            runtimeBase,
        ));
        const body = MessageBodyText.fromBlocks(after[0]!.content.blocks);
        assert.match(body, /# 演示技能/);
        assert.equal(body.includes("技能不存在或已删除"), false);
    });

    it("存在但无效（front matter 缺失）与禁用技能：仍附 SKILL.md 原文，不视为不存在", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const sk = testSessionKkv(ctx.conn);
        const entries: EffectiveSkill[] = [
            {
                name: "broken",
                displayName: null,
                description: null,
                domain: "project",
                overridden: false,
                disabled: false,
                disabledByGlobal: false,
                valid: false,
                invalidReason: "front matter 不可解析",
                effective: false,
            },
            {
                name: "off",
                displayName: null,
                description: null,
                domain: "global",
                overridden: false,
                disabled: true,
                disabledByGlobal: true,
                valid: true,
                effective: false,
            },
        ];
        const service = {
            // 错误通道迁移四期：effectiveSkills 走 Result 通道。
            effectiveSkills: async () => Result.ok(entries),
            // 错误通道迁移二期：readSkillFile 走 Result 通道。
            readSkillFile: async (): Promise<SkillFileContent> =>
                Result.ok({
                    domain: "project",
                    name: "x",
                    path: "SKILL.md",
                    content: SKILL_MD,
                    version: 1,
                }) as unknown as SkillFileContent,
        } as unknown as SkillService;

        const prepared = unwrap(await promptAssembler.prepare(
            [
                userMsg("m1", {
                    sessionId: session.id,
                    attachments: [skillAttach("broken"), skillAttach("off")],
                }),
            ],
            {
                sessionId: session.id,
                sessionKkv: sk,
                vfs: ctx.sessionVfs(project.id, session.id),
                skills: service,
                projectId: project.id,
            },
        ));
        const body = MessageBodyText.fromBlocks(prepared[0]!.content.blocks);
        assert.equal((body.match(/# 演示技能/g) ?? []).length, 2);
        assert.equal(body.includes("技能不存在或已删除"), false);
    });

    it("读盘竞态失败（判定存在但读取抛错）→ 按不存在提示，不写 seen", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const sk = testSessionKkv(ctx.conn);
        const skills = fakeSkillService({ names: ["demo"], readError: true });

        const prepared = unwrap(await promptAssembler.prepare(
            [
                userMsg("m1", { sessionId: session.id, attachments: [skillAttach("demo")] }),
                userMsg("m2", { id: "u2", sessionId: session.id, attachments: [skillAttach("demo")] }),
            ],
            {
                sessionId: session.id,
                sessionKkv: sk,
                vfs: ctx.sessionVfs(project.id, session.id),
                skills,
                projectId: project.id,
            },
        ));
        for (const m of prepared) {
            assert.match(MessageBodyText.fromBlocks(m!.content.blocks), /技能不存在或已删除/);
            assert.equal(MessageBodyText.fromBlocks(m!.content.blocks).includes('"alreadyReferenced"'), false);
        }
    });

    it("置位/压缩重置：可见窗口只剩后一条消息时 seen 重新开始 → 再次全文（镜像 T-PD3 可见窗口语义）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const sk = testSessionKkv(ctx.conn);
        const skills = fakeSkillService({ names: ["demo"] });
        const runtimeBase = {
            sessionId: session.id,
            sessionKkv: sk,
            vfs: ctx.sessionVfs(project.id, session.id),
            skills,
            projectId: project.id,
        };

        // 全窗口：m1 全文、m2 短标记
        const full = unwrap(await promptAssembler.prepare(
            [
                userMsg("m1", { id: "u1", sessionId: session.id, attachments: [skillAttach("demo")] }),
                userMsg("m2", { id: "u2", sessionId: session.id, attachments: [skillAttach("demo")] }),
            ],
            runtimeBase,
        ));
        assert.match(MessageBodyText.fromBlocks(full[0]!.content.blocks), /# 演示技能/);
        assert.match(MessageBodyText.fromBlocks(full[1]!.content.blocks), /"alreadyReferenced": true/);

        // 压缩/置位后可见窗口只剩 m2：skill seen 随窗口重置 → 再次全文
        const compacted = unwrap(await promptAssembler.prepare(
            [userMsg("m2", { id: "u2", sessionId: session.id, attachments: [skillAttach("demo")] })],
            runtimeBase,
        ));
        assert.match(MessageBodyText.fromBlocks(compacted[0]!.content.blocks), /# 演示技能/);
    });

    it("S0 前缀集不预填技能 key：常驻路径 seen 与 skill: 命名空间隔离", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const sk = testSessionKkv(ctx.conn);
        const skills = fakeSkillService({ names: ["demo"] });

        const prepared = unwrap(await promptAssembler.prepare(
            [userMsg("m1", { sessionId: session.id, attachments: [skillAttach("demo")] })],
            {
                sessionId: session.id,
                sessionKkv: sk,
                vfs: ctx.sessionVfs(project.id, session.id),
                skills,
                projectId: project.id,
                // 同名路径进 S0 不影响技能首次全文（skill:demo ≠ /demo）
                seenPaths: ["/demo"],
            },
        ));
        const body = MessageBodyText.fromBlocks(prepared[0]!.content.blocks);
        assert.match(body, /# 演示技能/);
        assert.equal(body.includes('"alreadyReferenced"'), false);
    });

    it("方向 B：可见历史 assistant 已 load 过的技能 → 后续 $ 引用 alreadyReferenced，不重复附全文", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const sk = testSessionKkv(ctx.conn);
        const skills = fakeSkillService({ names: ["demo"] });

        const prepared = unwrap(await promptAssembler.prepare(
            [
                // load 的全文以 tool_result 形式留在可见历史，无需再附
                assistantSkillLoadMsg("load", "demo"),
                userMsg("再用 $demo 检查", {
                    id: "u1",
                    sessionId: session.id,
                    attachments: [skillAttach("demo")],
                }),
            ],
            {
                sessionId: session.id,
                sessionKkv: sk,
                vfs: ctx.sessionVfs(project.id, session.id),
                skills,
                projectId: project.id,
            },
        ));
        const body = MessageBodyText.fromBlocks(prepared.at(-1)!.content.blocks);
        assert.match(body, /"alreadyReferenced": true/);
        assert.equal(body.includes("# 演示技能"), false);
    });

    it("方向 B 边界：assistant 的 read tool_use 不预填 seen（read 可能截断，与 load 不同语义）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const sk = testSessionKkv(ctx.conn);
        const skills = fakeSkillService({ names: ["demo"] });

        const prepared = unwrap(await promptAssembler.prepare(
            [
                assistantSkillLoadMsg("read", "demo"),
                userMsg("用 $demo", {
                    id: "u1",
                    sessionId: session.id,
                    attachments: [skillAttach("demo")],
                }),
            ],
            {
                sessionId: session.id,
                sessionKkv: sk,
                vfs: ctx.sessionVfs(project.id, session.id),
                skills,
                projectId: project.id,
            },
        ));
        const body = MessageBodyText.fromBlocks(prepared.at(-1)!.content.blocks);
        assert.match(body, /# 演示技能/);
        assert.equal(body.includes('"alreadyReferenced"'), false);
    });

    it("skills 未接线：skillAttach 附件原样带过（不读盘、不写 seen、不炸）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const sk = testSessionKkv(ctx.conn);

        const att = skillAttach("demo");
        const prepared = unwrap(await promptAssembler.prepare(
            [userMsg("m1", { sessionId: session.id, attachments: [att] })],
            {
                sessionId: session.id,
                sessionKkv: sk,
                vfs: ctx.sessionVfs(project.id, session.id),
            },
        ));
        assert.deepEqual(prepared[0]!.attachments, [att]);
        // 无可拼 body → wrap 恒等原文
        assert.equal(MessageBodyText.fromBlocks(prepared[0]!.content.blocks), "m1");
    });

    it("T-A2: skill 全文超附件预算 → skillAttach 降级 display:\"filename\" + 分段读取引导；恰好等于预算不降级", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const sk = testSessionKkv(ctx.conn);
        const runtimeBase = {
            sessionId: session.id,
            sessionKkv: sk,
            vfs: ctx.sessionVfs(project.id, session.id),
            projectId: project.id,
        };

        // 恰好等于预算：全文照旧（边界不降级）
        const exact = fakeSkillService({
            names: ["demo"],
            content: "x".repeat(ATTACH_PROMPT_CHAR_BUDGET),
        });
        const exactBody = MessageBodyText.fromBlocks((
                unwrap(await promptAssembler.prepare(
                    [
                        userMsg("m1", {
                            sessionId: session.id,
                            attachments: [skillAttach("demo")],
                        }),
                    ],
                    { ...runtimeBase, skills: exact },
                ))
            )[0]!.content.blocks);
        assert.match(exactBody, /<action name="skillAttach">/);
        assert.equal(exactBody.includes('"display"'), false);
        assert.equal(exactBody.includes("文件过长"), false);

        // 超过预算一个字符：降级
        const over = fakeSkillService({
            names: ["demo"],
            content: "x".repeat(ATTACH_PROMPT_CHAR_BUDGET + 1),
        });
        const overBody = MessageBodyText.fromBlocks((
                unwrap(await promptAssembler.prepare(
                    [
                        userMsg("m1", {
                            sessionId: session.id,
                            attachments: [skillAttach("demo")],
                        }),
                    ],
                    { ...runtimeBase, skills: over },
                ))
            )[0]!.content.blocks);
        assert.match(overBody, /<action name="skillAttach">/);
        assert.match(overBody, /"display": "filename"/);
        assert.match(overBody, /文件过长，可用 read 配合 offset\/limit 分段读取/);
        assert.equal((overBody.match(/xxxx/g) ?? []).length, 0);
    });

    it("T-A5: skill 超限降级后仍写 seen → 同会话后续同技能走 alreadyReferenced", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const sk = testSessionKkv(ctx.conn);
        const skills = fakeSkillService({
            names: ["demo"],
            content: "x".repeat(ATTACH_PROMPT_CHAR_BUDGET + 1),
        });

        const prepared = unwrap(await promptAssembler.prepare(
            [
                userMsg("m1", { id: "u1", sessionId: session.id, attachments: [skillAttach("demo")] }),
                userMsg("m2", { id: "u2", sessionId: session.id, attachments: [skillAttach("demo")] }),
            ],
            {
                sessionId: session.id,
                sessionKkv: sk,
                vfs: ctx.sessionVfs(project.id, session.id),
                skills,
                projectId: project.id,
            },
        ));
        assert.match(MessageBodyText.fromBlocks(prepared[0]!.content.blocks), /"display": "filename"/);
        const body2 = MessageBodyText.fromBlocks(prepared[1]!.content.blocks);
        assert.match(body2, /"alreadyReferenced": true/);
        assert.equal(body2.includes("文件过长"), false);
    });
});
