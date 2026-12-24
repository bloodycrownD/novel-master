/**
 * T-CA5（desktop 侧）：预览口径 parity —— buildSessionPromptInput（预览路径）
 * 在 definition 带 customAttach 时，产出的 messages 里含 <extra-info> 块。
 *
 * 预览/真实两路最终都经 prepareUserMessagesForPrompt → wrapUserMessageForLlm，
 * 这里只断言预览路径的 extra-info 注入行为，避免 UI 预览与发给模型的提示词悄无声息走偏。
 *
 * r3-dt-align 第 3 层：build 的分段弃权（shouldBail）。真实 build 有五段（解析
 * agent / 取可见消息 / assemble 工作区 / prepare 消息 / 拼 layout），这里逐段把
 * 判据翻真，钉住「返回 null 哨兵且**后续段一次都不执行**」——
 * 只断言「抛错」是不够的：把 bail 挪到最后一段同样会抛错，却把整趟重活跑完了。
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { TextBlocks } from "@novel-master/core/model/message";
import { ATTACH_PROMPT_CHAR_BUDGET } from "./core-shim.js";
// DefaultAgentDefinition 已随 service-rules R1 收进 internal（G-B 撤桶）：经 shim 直连 dist 深文件。
import { DefaultAgentDefinition } from "./core-shim.js";
import { Projects } from "../src/main/ipc/handlers/projects.js";
import { AgentRegistry } from "../src/main/ipc/handlers/agent-registry.js";
import { Agent } from "../src/main/ipc/handlers/agent.js";
import { Sessions } from "../src/main/ipc/handlers/sessions.js";
import { DesktopRuntimeSingleton } from "../src/main/runtime/desktop-runtime-singleton.js";
import type { DesktopNovelMasterRuntime } from "../src/main/runtime/desktop-runtime-singleton.js";
// 组装链单源在核心 SessionPromptInputManager（R7）：desktop 壳 buildAdapter 是
// 一行转调——本套件直测管理器。对象装配拍板②后管理器零参构造、依赖在类内经
// 取值属性按代取（CoreContainer），替身改挂同一登记表（见 makeManager 注）。
import { SessionPromptInputManager } from "../../../packages/core/dist/internal/domain/manager/chat/session-prompt-input.manager.js";
import { CoreServices } from "@novel-master/core/registry";
import type { MessageRuntimeService } from "@novel-master/core/service/message";
import {
    setupDesktopDbTestEnv,
    teardownDesktopDbTestEnv,
} from "./desktop-db-test-env.js";

/** 从消息 content（{ blocks: [...] }）里拼出纯文本，供断言关键字。 */
function bodyText(content: unknown): string {
    if (
        content == null ||
        typeof content !== "object" ||
        !Array.isArray((content as { blocks?: unknown }).blocks)
    ) {
        return "";
    }
    return (content as { blocks: unknown[] }).blocks
        .map((block) =>
            block != null &&
            typeof block === "object" &&
            (block as { type?: string }).type === "text"
                ? String((block as { text?: unknown }).text ?? "")
                : "",
        )
        .join("\n");
}

/**
 * 直构核心组装管理器（R7 后壳是一行转调）：对象装配拍板②后管理器零参构造，
 * 依赖在类内经取值属性按代取（CoreContainer）——替身改挂同一登记表（register
 * 只盖同名、不清行缓存，条目优先于行缓存，引擎 LazyRegistry 语义；真实栈
 * 切片仍取 rt，行为零变化）。`counts` 数各段的调用足迹：listBySession → list，
 * workplace 段起步（workplaceManager 行的 evaluateRuleView，assemble 的第一步）→
 * workplace，prepare 段起步 → skills。三个 describe（T-CA5 / T-A8 / 分段弃权）共用。
 *
 * 管理器现在经登记表内部行取依赖：workplaceManager / vfsManager 各在弃权检查点②
 * 之后取一次（`this.workplaceManager` / `this.vfs`），不再有 vfs 行工厂可数，所以
 * workplace 足迹改数 evaluateRuleView，vfs 读口替身改挂 vfsManager 行本身。
 *
 * skills 足迹挂内部行 promptAssembler 的 prepare 读：管理器取值属性改直构
 * SkillsManager（不走登记表行），旧 deps.skills 探针没有缝；prepare 段在
 * assemble 之后的检查点后才触登记表，promptAssembler 行读与旧 skills() 调用
 * 同段同界（都在 assemble 后、layout 前），弃权边界语义不变。内部行名不在
 * CoreServices 的应用类型面上，替身登记经一次窄断言过面（仅测试替身用）。
 */
function makeManager(
    rt: DesktopNovelMasterRuntime,
    counts?: { list: number; workplace: number; skills: number },
    wrapVfs?: (base: ReturnType<typeof CoreServices.get<"vfsManager">>) => ReturnType<typeof CoreServices.get<"vfsManager">>,
): SessionPromptInputManager {
    if (counts != null || wrapVfs != null) {
        if (counts != null) {
            // messages 足迹：Proxy 转发、只拦 listBySession（行面类型齐全，直登）。
            const messagesProbe = new Proxy(rt.messages, {
                get(target, prop, receiver) {
                    if (prop === "listBySession") {
                        return (...args: Parameters<MessageRuntimeService["listBySession"]>) => {
                            counts.list += 1;
                            return target.listBySession(...args);
                        };
                    }
                    return Reflect.get(target, prop, receiver);
                },
            });
            CoreServices.register("messageRuntimeService", messagesProbe);
        }
        // workplace 足迹：workplaceManager 行的 evaluateRuleView（assemble 的第一步，
        // 在弃权检查点②之后才执行）。分段弃权用例显式传 definition 短路 resolver——
        // agent 定义解析也可能取登记表行，不短路时解析段的调用会污染「弃权后计数
        // 为 0」的判据。
        if (counts != null) {
            const workplaceManager = CoreServices.get("workplaceManager");
            const workplaceProbe = new Proxy(workplaceManager, {
                get(target, prop, receiver) {
                    if (prop === "evaluateRuleView") {
                        return (...args: Parameters<typeof workplaceManager.evaluateRuleView>) => {
                            counts.workplace += 1;
                            return target.evaluateRuleView(...args);
                        };
                    }
                    return Reflect.get(target, prop, receiver);
                },
            });
            CoreServices.register("workplaceManager", workplaceProbe);
            const promptAssembler = (CoreServices as unknown as { get(name: string): unknown }).get("promptAssembler") as object;
            const skillsProbe = new Proxy(promptAssembler, {
                get(target, prop, receiver) {
                    if (prop === "prepare") counts.skills += 1;
                    return Reflect.get(target, prop, receiver);
                },
            });
            (CoreServices as unknown as { register(name: string, value: unknown): void }).register("promptAssembler", skillsProbe);
        }
    }
    if (wrapVfs != null) {
        CoreServices.register("vfsManager", wrapVfs(CoreServices.get("vfsManager")));
    }
    return new SessionPromptInputManager();
}

describe("session-prompt-input.service (T-CA5 desktop)", () => {
    let tempDir: string;
    let projectId: string;
    let sessionId: string;

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-desktop-session-prompt-"));

        const project = await Projects.create({ name: "extra-info-preview" });
        assert.equal(project.ok, true);
        if (!project.ok) return;
        projectId = project.data.id;

        // 注册空白 agent 并设为 workspace 当前，保证 session create 能复制到 agentId。
        const agent = await AgentRegistry.createBlank();
        assert.equal(agent.ok, true);
        if (!agent.ok) return;
        const setAgent = await Agent.setCurrent({ agentId: agent.data.agentId });
        assert.equal(setAgent.ok, true);

        const session = await Sessions.create({
            projectId,
            title: "extra-info-session",
        });
        assert.equal(session.ok, true);
        if (!session.ok) return;
        sessionId = session.data.id;

        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        await rt.messages.append(sessionId, "user", new TextBlocks("你好，请记住附加信息"));
    });

    after(async () => {
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("T-CA5: definition.prompts.customAttach 非空时预览路径 messages 含 <extra-info> 块", async () => {
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const base = DefaultAgentDefinition.build("extra-info-agent");
        // 与 domain prompts.customAttach 对齐；wrap 阶段在 </user-ops> 后注入 <extra-info>。
        // AgentDefinition 全字段 readonly，定制走展开构造而不是属性赋值。
        const definition = {
            ...base,
            prompts: { ...base.prompts, customAttach: "这是常驻附加信息：优先级最高" },
        };
        // R7 后 definition 走核心解析链（resolver 会话绑定：session.agentId → 登记表
        // 两层解析）：定义写进登记表全局层、当前指针指向它，再把会话绑定同步到
        // 当前指针（setAgentBinding(null) = 同步 workspace 当前默认），断言期望值逐字不变。
        const upserted = await rt.agentRegistry.upsert("extra-info-agent", definition);
        if (!upserted.ok) throw upserted.error;
        const setAgent = await Agent.setCurrent({ agentId: "extra-info-agent" });
        assert.equal(setAgent.ok, true);
        const bound = await Sessions.setAgentBinding({ sessionId, agentId: null });
        assert.equal(bound.ok, true);

        const bundleResult = await makeManager(rt).build({ projectId, sessionId });
        if (!bundleResult.ok) throw bundleResult.error;
        // null 是 shouldBail 的弃权哨兵：本用例输入合法，弃权即实现回归。
        assert.ok(bundleResult.value != null, "合法输入不得弃权");
        const bundle = bundleResult.value;

        const userBody = bundle.ctx.messages
            .filter((m) => m.role === "user")
            .map((m) => bodyText(m.content))
            .join("\n");

        assert.match(
            userBody,
            /<extra-info>/,
            "预览路径产出的 user 消息体应包含 <extra-info> 块",
        );
        assert.match(
            userBody,
            /这是常驻附加信息：优先级最高/,
            "customAttach 文本应原样出现在 extra-info 块内",
        );
    });
});

/**
 * T-A8（desktop 侧）：附件预算降级 parity —— 预览链与实发链同一口径。
 *
 * 预算降级此前只在 core 的 prepare 单测里钉过，双端 service 侧零断言，实现方
 * 以「一致性由 prepare 单源结构性保证」判过。本用例把结构性保证**落成一条会红
 * 的断言**：超大文本附件经 buildSessionPromptInput（预览路径）产出后，attach
 * XML 必须是 filename 档 + 「文件过长，可用 read 配合 offset/limit 分段读取」
 * 引导文案，且不得残留正文——真发链（agent-runner）走同一个 prepare，出现分歧
 * 时这条会红。
 *
 * 与 mobile 侧同款：真 DB / 真 VFS，只在最后一步断言 prepare 的降级形态。
 */
describe("session-prompt-input.service 附件预算降级 parity（T-A8）", () => {
    let tempDir: string;
    let projectId: string;
    let sessionId: string;

    /** 超预算附件路径（统一路径模型 = 会话 workplace 子树绝对路径）。 */
    let HUGE_PATH: string;
    /**
   * 超预算正文长度 = 预算 + 1。
   *
   * 预算来源：core `ATTACH_PROMPT_CHAR_BUDGET`（public 子路径已导出），
   * 直接引用常量——预算值若调整，这里自动跟随，不会以「不降级」红脸告警。
   */
    const OVER_BUDGET_BODY = "H".repeat(ATTACH_PROMPT_CHAR_BUDGET + 1);

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-desktop-attach-budget-"));
        const project = await Projects.create({ name: "attach-budget" });
        assert.equal(project.ok, true);
        if (!project.ok) return;
        projectId = project.data.id;
        const agent = await AgentRegistry.createBlank();
        assert.equal(agent.ok, true);
        if (!agent.ok) return;
        const setAgent = await Agent.setCurrent({ agentId: agent.data.agentId });
        assert.equal(setAgent.ok, true);
        const session = await Sessions.create({ projectId, title: "attach-budget" });
        assert.equal(session.ok, true);
        if (!session.ok) return;
        sessionId = session.data.id;

        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        // 真写一份超预算正文进 VFS：prepare 首次全文 hydrate 走
        // file_cache miss → vfs.read 这条路。
        HUGE_PATH = `/projects/${projectId}/sessions/${sessionId}/workplace/huge.md`;
        await rt.vfs().write(HUGE_PATH, OVER_BUDGET_BODY);
        // content: null ⇒ prepare 不走「已是 action XML」旁路，预算判据真的生效。
        await rt.messages.append(sessionId, "user", new TextBlocks("帮我看看这个附件"), {
            attachments: [
                {
                    name: HUGE_PATH,
                    source: "attach",
                    type: "text",
                    content: null,
                    path: HUGE_PATH,
                },
            ],
        });
    });

    after(async () => {
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("T-A8: 超预算文本附件在预览路径降级为 filename 档引导文案（与实发链同口径）", async () => {
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const bundleResult = await makeManager(rt).build({ projectId, sessionId });
        if (!bundleResult.ok) throw bundleResult.error;
        const bundle = bundleResult.value;
        assert.ok(bundle != null, "不传 options 不得弃权（行为零变化）");

        const attachXml = bundle.ctx.messages[0]?.attachments?.[0]?.content ?? "";
        // ① 降级文案：与实发链同一份 OVERSIZED_ATTACH_NOTE。
        assert.match(
            attachXml,
            /文件过长，可用 read 配合 offset\/limit 分段读取/,
            "预览路径产出的 attach XML 应含超预算降级引导文案",
        );
        // ② display 强制 filename 档（action JSON 里的 display 字段）。
        assert.match(
            attachXml,
            /"display": "filename"/,
            "超预算降级应把 display 强制成 filename 档",
        );
        // ③ 正文确实没进 XML（否则「降级」只是加了一句提示，白烧 token）。
        assert.equal(
            attachXml.includes("HHH"),
            false,
            "降级后不应把超预算正文塞回 attach XML",
        );
        // ④ 包裹后的消息体里同样能看到降级文案（预览渲染消费的就是它）。
        assert.match(
            bodyText(bundle.ctx.messages[0]?.content),
            /文件过长，可用 read 配合 offset\/limit 分段读取/,
            "包裹后的 user 消息体也应能看到降级文案",
        );
    });
});

/**
 * r3-dt-align 第 3 层：build 分段弃权。
 *
 * 探针口径：`buildSessionPromptInput` 的五段各自在 runtime 上留下可数的足迹——
 * ① 解析 agent（无 runtime 足迹）② `messages.listBySession` ③ `workplace()` /
 * `sessionVfs()` + assemble ④ `skills()`（prepare 的参数）⑤ 拼 layout。
 * 于是「第 N 个检查点翻真 ⇒ 第 N+1 段没跑」是可以真断言的，而不是靠时序赌。
 */
describe("session-prompt-input.service：build 分段弃权（r3-dt-align）", () => {
    let tempDir: string;
    let projectId: string;
    let sessionId: string;

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-desktop-build-bail-"));
        const project = await Projects.create({ name: "build-bail" });
        assert.equal(project.ok, true);
        if (!project.ok) return;
        projectId = project.data.id;
        const agent = await AgentRegistry.createBlank();
        assert.equal(agent.ok, true);
        if (!agent.ok) return;
        const setAgent = await Agent.setCurrent({ agentId: agent.data.agentId });
        assert.equal(setAgent.ok, true);
        const session = await Sessions.create({ projectId, title: "build-bail" });
        assert.equal(session.ok, true);
        if (!session.ok) return;
        sessionId = session.data.id;
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        await rt.messages.append(sessionId, "user", new TextBlocks("他把伞收了"));
    });

    after(async () => {
        await teardownDesktopDbTestEnv(tempDir);
    });

    /** 第 flipAt 个检查点（1 起）起恒真。 */
    function bailAt(flipAt: number): () => boolean {
        let calls = 0;
        return () => {
            calls += 1;
            return calls >= flipAt;
        };
    }

    // 分段弃权用例统一显式传定义：resolver 的 agent 定义解析（file-based 仓储）
    // 也会取登记表行——workplace 探针缝，显式定义短路 resolver 段，evaluateRuleView
    // 计数回到「装配段起步」专属坐标，「弃权后计数为 0」的判据不被解析段污染。
    // 定义带空的 workplace 块（空白 agent 没有这个块，assemble 会在第一步之前直接
    // 返回空结果，workplace 足迹无从计数）；工作区本身没有文件，assemble / prepare
    // 的五段结构不变。
    const blank = DefaultAgentDefinition.build("build-bail");
    const definition = { ...blank, prompts: { ...blank.prompts, workplace: "【工作区】" } };

    it("检查点①（解析 agent 之后）翻真：取消息一步都不许跑", async () => {
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const counts = { list: 0, workplace: 0, skills: 0 };
        const r1 = await makeManager(rt, counts).build(
            { projectId, sessionId },
            undefined,
            { shouldBail: bailAt(1) },
        );
        assert.ok(r1.ok && r1.value === null, "第①段弃权应返回 null 哨兵（error-matrix-final R3）");
        assert.equal(counts.list, 0, "第①段弃权后不应再取可见消息");
    });

    it("检查点②（取消息之后）翻真：工作区装配不许起步", async () => {
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const counts = { list: 0, workplace: 0, skills: 0 };
        const r2 = await makeManager(rt, counts).build(
            { projectId, sessionId },
            definition,
            { shouldBail: bailAt(2) },
        );
        assert.ok(r2.ok && r2.value === null, "第②段弃权应返回 null 哨兵");
        assert.equal(counts.list, 1, "第②检查点前应已取过一次可见消息");
        assert.equal(
            counts.workplace,
            0,
            "第②段弃权后不应再取 workplace/VFS 句柄（装配未起步）",
        );
    });

    it("检查点③（工作区装配之后）翻真：prepare 段不许起步", async () => {
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const counts = { list: 0, workplace: 0, skills: 0 };
        const r3 = await makeManager(rt, counts).build(
            { projectId, sessionId },
            definition,
            // 八期给 listBySession 加了 checkpoint（分片级），shouldBail 的调用次数
            // 因此前移，"第 N 次调用" 不再是稳定坐标。改用**足迹判据**：workplace 句柄
            // 已取过（装配起步）且 skills 还没取（prepare 未进）时才翻真。
            { shouldBail: () => counts.workplace > 0 && counts.skills === 0 },
        );
        assert.ok(r3.ok && r3.value === null, "第③段弃权应返回 null 哨兵");
        assert.ok(counts.workplace > 0, "第③检查点前应已装配过工作区显示");
        assert.equal(
            counts.skills,
            0,
            "第③段弃权后不应再进入 prepare 段（skills 只在 prepare 的参数里取）",
        );
    });

    it("检查点④（prepare 之后）翻真：四段足迹全见过才抛（layout 不再碰 runtime）", async () => {
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const counts = { list: 0, workplace: 0, skills: 0 };
        const r4 = await makeManager(rt, counts).build(
            { projectId, sessionId },
            definition,
            // 同上：四段足迹全部出现过（list/workplace/skills 各 ≥1）才翻真，
            // 不依赖 shouldBail 的调用序号。
            { shouldBail: () => counts.list >= 1 && counts.workplace >= 1 && counts.skills >= 1 },
        );
        assert.ok(r4.ok && r4.value === null, "第④段弃权应返回 null 哨兵");
        // 与③的区分点：prepare 已经跑过（skills 足迹 ≥1）——④是最后一段边界，
        // 此后 layout 拼装是纯计算，不再有 runtime 足迹可数，故以「前三段 IO
        // 全部发生 + 仍抛弃权错误」钉住检查点确实落在 prepare 之后。
        assert.ok(
            counts.list >= 1 && counts.workplace >= 1 && counts.skills >= 1,
            "第④检查点前 list/workplace/skills 三段足迹都该在（证明翻真位置正确）",
        );
    });

    it("workplace 段内中止：assemble 文件粒度抛错 → build 返回 null 哨兵", async () => {
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const project = await Projects.create({ name: "wp-bail" });
        assert.equal(project.ok, true);
        if (!project.ok) return;
        const session = await Sessions.create({
            projectId: project.data.id,
            title: "wp-bail",
        });
        assert.equal(session.ok, true);
        if (!session.ok) return;
        const { projectId, sessionId } = {
            projectId: project.data.id,
            sessionId: session.data.id,
        };

        // 规则只存在条目上（无会话级规则副本）：工作区里真写两个文件（文件规则默认
        // 纳入），新会话的 file_cache 必 miss → 逐文件回填读 VFS。
        const workplaceRoot = `/projects/${projectId}/sessions/${sessionId}/workplace`;
        const writtenA = await rt.vfs().write(`${workplaceRoot}/a.md`, "甲");
        assert.equal(writtenA.ok, true);
        const writtenB = await rt.vfs().write(`${workplaceRoot}/b.md`, "乙");
        assert.equal(writtenB.ok, true);

        // 数 vfs.read：shouldBail 在第一个文件回填后翻真，第二个文件的检查点
        // 上 assemble 返回取消 → build 收成 null 哨兵。vfs 探针挂 vfsManager 行
        // （不再改写 runtime 对象）。
        let readCalls = 0;
        const realVfsManager = CoreServices.get("vfsManager");
        const base = DefaultAgentDefinition.build("wp-bail");
        const definition = {
            ...base,
            prompts: { ...base.prompts, persist: [], dynamic: [], workplace: "【工作区】" },
        };
        const rw = await makeManager(rt, undefined, (vfs) => new Proxy(vfs, {
            get(target, prop, receiver) {
                if (prop === "read") {
                    return async (path: string) => {
                        readCalls += 1;
                        return target.read(path);
                    };
                }
                return Reflect.get(target, prop, receiver);
            },
        })).build({ projectId, sessionId }, definition, {
            shouldBail: () => readCalls >= 1,
        });
        assert.ok(rw.ok && rw.value === null, "assemble 的文件粒度中止必须收成 null 哨兵（error-matrix-final R3）");
        assert.equal(readCalls, 1, "第二个文件的 read 不该发生（文件粒度检查点）");
        CoreServices.register("vfsManager", realVfsManager);
    });

    it("判据恒假 / 不传 options ⇒ 行为零变化（弃权检查点不许误伤）", async () => {
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const counts = { list: 0, workplace: 0, skills: 0 };
        const bundleResult = await makeManager(rt, counts).build(
            { projectId, sessionId },
            definition,
            { shouldBail: () => false },
        );
        if (!bundleResult.ok) throw bundleResult.error;
        const bundle = bundleResult.value;
        assert.ok(bundle != null, "判据恒假时不得弃权（行为零变化）");
        // rawMessages 字段随读口薄壳退役收掉（CR r2 finding 1）：可见消息口径改看
        // 组装产物 ctx.messages（单条可见消息 prepare 后仍 1 进 1 出）。
        assert.equal(bundle.ctx.messages.length, 1);
        assert.ok(counts.list >= 1 && counts.workplace >= 1 && counts.skills >= 1);

        // 预览消费方（不传 options）：同一条组装链的零变化口径。
        const previewResult = await makeManager(rt).build({ projectId, sessionId });
        if (!previewResult.ok) throw previewResult.error;
        const previewBundle = previewResult.value;
        assert.ok(previewBundle != null, "不传 options 不得弃权");
        assert.equal(previewBundle.ctx.messages.length, 1);
    });
});

