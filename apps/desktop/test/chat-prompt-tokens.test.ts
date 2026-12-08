/**
 * Desktop chat-prompt-tokens T-T9：source===api ⇒ estimated:false, counterKind:api。
 *
 * stream-metrics-native ④：补一条「无模型早退」用例，钉住这条早退路径的读数已经是
 * 真 cl100k 计数（而不是 `ceil(chars / 3.35)` 字符折算）。
 *
 * 分词器收敛 Step 6（T-T10）：service 层只面对 manager / service（core 家族注册
 * 中心契约），模块图不含驱动包引用——原「兜底 registry 显式转发」形态护栏随
 * withRealFallbackCounter 退役，改为 services 目录零驱动 import 的守卫。
 *
 * message-token-cache Step 4 / T-TC6：读口已加 300ms trailing debounce + 同参
 * 在途合并。扩展用例验证：rapid 双触发合并一次底层计算；并发 5 触发在途合并
 * 一次；trailing 语义（窗口内不执行、窗口过后必有最终一次、不吞任何一击）。
 *
 * token-source-label T-TL3：label 已由 main 的 buildTokenStats 经 core
 * formatTokenSourceBadge/formatContextUsageLabel 拼好随 stats 下发
 * （PromptChatTokenStatsResponse.label），deprecated 的
 * formatChatTokenStatsLabel/loadChatPromptTokenLabelResilient 链已删除；
 * renderer 纯渲染 stats.label（X1 清零 + 无 `~` 拼装残留）。
 */
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { after, before, beforeEach, describe, it } from "node:test";
import type { WebContents } from "electron";
import { TokenFormat } from "@novel-master/core/common";
import { promptWholeCache, sessionApiPromptTokenCache } from "./core-shim.js";
import {
    IPC_CHANNELS,
    type PromptChatTokenStatsResponse,
    type PromptChatTokenUpdatedPayload,
} from "../shared/ipc-types.js";
import { DesktopRuntimeSingleton } from "../src/main/runtime/desktop-runtime-singleton.js";
import type { DesktopNovelMasterRuntime } from "../src/main/runtime/desktop-runtime-singleton.js";
import { Agent } from "../src/main/ipc/handlers/agent.js";
import { AgentRegistry } from "../src/main/ipc/handlers/agent-registry.js";
import { Messages } from "../src/main/ipc/handlers/messages.js";
import { Projects } from "../src/main/ipc/handlers/projects.js";
import { Providers } from "../src/main/ipc/handlers/providers.js";
import { Sessions } from "../src/main/ipc/handlers/sessions.js";
import { PromptChatTokenUpdatedForwarder } from "../src/main/ipc/forward-prompt-chat-token-updated.js";
import { ChatPromptTokensService } from "../src/main/services/chat-prompt-tokens.service.js";
import {
    setupDesktopDbTestEnv,
    teardownDesktopDbTestEnv,
} from "./desktop-db-test-env.js";

/**
 * 错误通道迁移四期：读口已知失败沿 `Result` 上行，本套件只走成功路径——
 * err 直接炸出（红即修复信号），value 的 null 哨兵（抑制/弃权）交由各用例自判。
 */
async function loadStatsOrThrow(
    ...args: Parameters<typeof ChatPromptTokensService.load>
): Promise<PromptChatTokenStatsResponse> {
    const stats = await ChatPromptTokensService.load(...args);
    if (!stats.ok) throw stats.error;
    if (stats.value == null) throw new Error("期望非 null stats（本套件不走抑制/弃权路径）");
    return stats.value;
}

describe("chat-prompt-tokens.service", () => {
    let tempDir: string;
    let projectId: string;
    let sessionId: string;
    /** workspace 当前模型 id：清掉会话覆盖后要原样还原，别把用例间的状态串起来。 */
    let savedModelId: string;
    /** `before` 里建的空白 agent id：T-T9c 要改它的系统提示词。 */
    let agentId: string;
    /** 第二相推送（main → renderer）的捕获：main.ts 的窗口解析器在测试里换成假 webContents。 */
    const pushed: PromptChatTokenUpdatedPayload[] = [];

    /** 等某会话的第二相推送（带超时，避免用例悬挂）。 */
    async function waitForPush(
        targetSessionId: string,
        timeoutMs = 4000,
    ): Promise<PromptChatTokenUpdatedPayload | null> {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
            const hit = pushed.find((p) => p.sessionId === targetSessionId);
            if (hit != null) {
                return hit;
            }
            await new Promise((resolve) => setTimeout(resolve, 25));
        }
        return null;
    }

    before(async () => {
        PromptChatTokenUpdatedForwarder.setTarget(
            () =>
                ({
                    send: (channel: string, payload: unknown) => {
                        if (channel === IPC_CHANNELS.PROMPT_CHAT_TOKEN_UPDATED) {
                            pushed.push(payload as PromptChatTokenUpdatedPayload);
                        }
                    },
                }) as unknown as WebContents,
        );

        ({ tempDir } = await setupDesktopDbTestEnv("nm-desktop-chat-tokens-"));

        const project = await Projects.create({ name: "token-stats" });
        assert.equal(project.ok, true);
        if (!project.ok) {
            return;
        }
        projectId = project.data.id;

        // 新 core 下会话始终独立持有 agentId + modelId：create 会从 workspace 当前指针复制，
        // 这里先注册空白 agent、保存模型并都设为 workspace 当前，保证 create 能把两者落进 session 配置。
        const agent = await AgentRegistry.createBlank();
        assert.equal(agent.ok, true);
        if (!agent.ok) {
            return;
        }
        const setAgent = await Agent.setCurrent({ agentId: agent.data.agentId });
        assert.equal(setAgent.ok, true);
        if (!setAgent.ok) {
            return;
        }
        agentId = agent.data.agentId;

        // 新 core 下 providerModels.save 会校验 provider 存在，先注册一个 openai 协议网关，
        // 再拿它返回的 providerId 去保存模型并设为 workspace 当前模型。
        const provider = await Providers.create({
            protocol: "openai",
            baseUrl: "https://api.openai.com/v1",
            displayName: "openai-test",
            apiKey: "sk-test",
        });
        assert.equal(provider.ok, true, provider.ok ? "" : provider.error.message);
        if (!provider.ok) {
            return;
        }

        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const saved = await rt.providerModels.save(
            provider.data.providerId,
            "gpt-4o",
        );
        // 四期签名：save 沿 Result 回传，解包取实体。
        if (!saved.ok) throw saved.error;
        await rt.state.setCurrentModelId(saved.value.id);
        savedModelId = saved.value.id;

        const session = await Sessions.create({
            projectId,
            title: "token-session",
        });
        assert.equal(session.ok, true);
        if (!session.ok) {
            return;
        }
        sessionId = session.data.id;
    });

    after(async () => {
        sessionApiPromptTokenCache.clearAll();
        ChatPromptTokensService.resetDebounceForTests();
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("T-T9: source===api ⇒ estimated:false && counterKind:api（label 记号「远程 =」）", async () => {
        sessionApiPromptTokenCache.set(sessionId, {
            promptTokens: 24_000,
            updatedAt: Date.now(),
        });

        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const stats = await loadStatsOrThrow(rt, {
            projectId,
            sessionId,
        });

        assert.equal(stats.estimated, false);
        assert.equal(stats.counterKind, "api");
        assert.equal(stats.tokenCount, 24_000);
        assert.equal(stats.source, "api");

        // T-TL3 对拍：main 下发的 label 与 core 单源（badge + 拼装）重算完全一致。
        const expected = TokenFormat.contextUsageLabel(
            stats.tokenCount,
            stats.contextWindow,
            TokenFormat.sourceBadge(stats.source, stats.counterKind, stats.estimated),
        );
        assert.equal(stats.label, expected);
        // api 真值 → 远程 =（无 ~，无「上次请求」旧后缀）。
        assert.match(stats.label, /^远程 = 24k \/ 128k \(\d+%\)$/);
    });

    it("T-T9b: 无 API 占用 ⇒ 两阶段：首帧估算（L1 冷）→ 后台暖机 → 主动推送精确读数", async () => {
        sessionApiPromptTokenCache.clearAll();
        // L1 清空：本用例要锁「首帧估算」态，前序用例/其它内容的整串条目
        // 虽按内容指纹寻址，清掉最稳（fresh 库无 KKV 种子，无跨重启残留）。
        promptWholeCache.clearForTests();
        pushed.length = 0;

        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        // 首帧：preferEstimate 且 L1 冷 → 廉价估算即回（gpt ≈），服务侧安排
        // 后台暖机（家族真分词器 + L1 写入）。
        const first = await loadStatsOrThrow(rt, {
            projectId,
            sessionId,
        });
        assert.equal(first.source, "local");
        assert.equal(first.counterKind, "heuristic");
        assert.equal(first.estimated, true);
        assert.match(first.label, /^gpt ≈ \S+ \/ 128k \(\d+%\)$/);

        // 第二相必须**主动送达**（手动压缩/置位/回滚这类一次性动作之后没有
        // 「下一次触发」再让 renderer 自己去问，只暖 L1 会让 chip 停在估算档
        // `gpt ≈`——用户实报「手动压缩后分词器变成 gpt 兜底」）。推送恒为精确档。
        const pushedStats = await waitForPush(sessionId);
        assert.ok(pushedStats != null, "暖机完成后应推送精确读数（第二相投递）");
        assert.equal(pushedStats.stats.estimated, false);
        assert.equal(pushedStats.stats.source, "local");
        assert.equal(pushedStats.stats.counterKind, "tiktoken");
        assert.match(pushedStats.stats.label, /^gpt = \S+ \/ 128k \(\d+%\)$/);

        // 且 L1 已暖：renderer 若自己再问一次（消息/step 事件触发的常规刷新）
        // 同样直读精确档，两条路径不打架。
        const second = await loadStatsOrThrow(rt, {
            projectId,
            sessionId,
        });
        assert.equal(second.counterKind, "tiktoken");
        assert.equal(second.estimated, false);
        assert.match(second.label, /^gpt = \S+ \/ 128k \(\d+%\)$/);
        const expected = TokenFormat.contextUsageLabel(
            second.tokenCount,
            second.contextWindow,
            TokenFormat.sourceBadge(second.source, second.counterKind, second.estimated),
        );
        assert.equal(second.label, expected);
    });

    /**
   * r3-cache-3：第二相投递**不许重跑 build**（build 调用 0 次），但「暖机期间
   * 模型已变」时仍要补读一次。
   *
   * 探针选 `runtime.messages.listBySession`：`buildSessionPromptInput` 每跑一次
   * 恰好取一次可见消息（与 T-DA1/T-CW2 同款口径），而「拉全部可见消息 + assemble
   * workplace + hydrate skill 全文 + 渲染整串提示词」正是要消灭的那趟秒级重活。
   * 改前投递前的补读会再跑一次 build（计数 2），改后只有首帧那一次（计数 1）。
   *
   * 用例各自新建会话（与 T-CW 同款理由）：L1 整串条目按内容指纹寻址、且精确档
   * 会落进该会话的 KKV，复用 `sessionId` 会让「首帧估算」这个前提直接不成立
   * （T-T9b 已经把那条精确档写进 KKV，`clearForTests` 只清内存不清盘）。
   */
    describe("T-T9b-x: 第二相投递不重跑 build（r3-cache-3）", () => {
        /** 新建一个带正文的冷会话（内容各不相同 → 内容指纹也各不相同）。 */
        async function createColdSession(
            name: string,
            text: string,
        ): Promise<string> {
            const project = await Projects.create({ name });
            assert.equal(project.ok, true);
            if (!project.ok) {
                throw new Error("创建项目失败");
            }
            const session = await Sessions.create({
                projectId: project.data.id,
                title: name,
            });
            assert.equal(session.ok, true);
            if (!session.ok) {
                throw new Error("创建会话失败");
            }
            await Messages.append({
                sessionId: session.data.id,
                role: "user",
                text,
            });
            return session.data.id;
        }

        /** 数 build 次数的 runtime 探针（与 T-DA1/T-CW2 同款）。 */
        function probeBuildCount(runtime: DesktopNovelMasterRuntime): {
            rt: DesktopNovelMasterRuntime;
            readonly listCalls: () => number;
        } {
            let listCalls = 0;
            const countingMessages = new Proxy(runtime.messages, {
                get(target, prop, receiver) {
                    if (prop === "listBySession") {
                        return async (...args: unknown[]) => {
                            listCalls += 1;
                            return (
                                target.listBySession as (...a: unknown[]) => Promise<unknown>
                            )(...args);
                        };
                    }
                    return Reflect.get(target, prop, receiver);
                },
            });
            const probeRt = new Proxy(runtime, {
                get(target, prop, receiver) {
                    if (prop === "messages") {
                        return countingMessages;
                    }
                    return Reflect.get(target, prop, receiver);
                },
            }) as DesktopNovelMasterRuntime;
            return { rt: probeRt, listCalls: () => listCalls };
        }

        beforeEach(() => {
            sessionApiPromptTokenCache.clearAll();
            ChatPromptTokensService.resetDebounceForTests();
            pushed.length = 0;
        });

        it("T-T9b2: 补推送路径不重跑 build（首帧之后 buildSessionPromptInput 调用 0 次）", async () => {
            const rtR = await DesktopRuntimeSingleton.get();
            if (!rtR.ok) throw rtR.error;
            const rt = rtR.value;
            const coldSessionId = await createColdSession(
                "cache3-nobuild",
                "他把伞收了，窗外的雨顺着玻璃往下淌，街灯在水洼里碎成一片橙。".repeat(7),
            );
            const probe = probeBuildCount(rt);
            const scope = { projectId: projectId, sessionId: coldSessionId };

            // 冷会话 ⇒ 首帧走廉价估算档（gpt ≈），并顺带排一次后台暖机。
            const first = await loadStatsOrThrow(probe.rt, scope);
            assert.equal(first.estimated, true, "冷会话首帧应仍是估算档（前提）");
            assert.equal(probe.listCalls(), 1, "首帧恰好跑一次 build（前提）");

            // 暖机跑完 → 第二相投递：直接推手里那份精确档，**不再 build**。
            const pushedStats = await waitForPush(coldSessionId);
            assert.ok(pushedStats != null, "暖机完成后应推送精确读数（第二相投递）");
            assert.equal(pushedStats.stats.estimated, false);
            assert.equal(pushedStats.stats.source, "local");
            assert.equal(pushedStats.stats.counterKind, "tiktoken");
            assert.match(pushedStats.stats.label, /^gpt = \S+ \/ 128k \(\d+%\)$/);
            assert.equal(
                probe.listCalls(),
                1,
                "补推送路径重跑了 build（buildSessionPromptInput 应只在首帧跑 1 次）",
            );

            // 反面对照：后续自己再问一口仍是精确档（说明「少跑的那趟」没把读数搞丢），
            // 而这一次读口自己那一趟 build 照跑 —— 探针确实在数。
            const second = await loadStatsOrThrow(probe.rt, scope);
            assert.equal(second.estimated, false);
            assert.equal(second.counterKind, "tiktoken");
            assert.equal(probe.listCalls(), 2, "后续这次读口应恰好再跑一次 build");
        });

        it("T-T9b3: 暖机期间换了模型 ⇒ 补读一次（不让旧模型的精确档闪进 UI）", async () => {
            const rtR = await DesktopRuntimeSingleton.get();
            if (!rtR.ok) throw rtR.error;
            const rt = rtR.value;
            const coldSessionId = await createColdSession(
                "cache3-modelswitch",
                "雨还没停。屋里暖气烘着，玻璃上那层水雾被指尖抹开一条缝。".repeat(7),
            );

            // 第二个探针：卡住「模型是否已变」那一次判活读会话配置的轻查询。
            //
            // 卡 `sessions.getSessionAgentConfig` 而不是别的：判活是
            // 「先读会话配置、再读 agent 定义、比 savedModelId」，**要卡在读会话
            // 配置那一刻**——卡晚了就等于拿切换前的旧值去比，测不出东西。
            // 调用序：① build 的 resolveAgentForProject ② computeChatPromptTokenStats
            // 读 savedModelId ③ 投递判活。所以从第 3 次起卡。
            //
            // 真实时序下「暖机跑完」与「用户切模型」之间的窗口极窄，靠自然撞出来
            // 等于没有牙齿，所以把它撑开：卡住判活 → 切模型 → 放行。
            let configReads = 0;
            let releaseJudge!: () => void;
            const judgeGate = new Promise<void>((resolve) => {
                releaseJudge = resolve;
            });
            const gatedSessions = new Proxy(rt.sessions, {
                get(target, prop, receiver) {
                    if (prop === "getSessionAgentConfig") {
                        return async (...args: unknown[]) => {
                            configReads += 1;
                            if (configReads >= 3) {
                                await judgeGate;
                            }
                            return (
                                target.getSessionAgentConfig as (
                                    ...a: unknown[]
                                ) => Promise<unknown>
                            )(...args);
                        };
                    }
                    return Reflect.get(target, prop, receiver);
                },
            });
            const probe = probeBuildCount(rt);
            const gatedRt = new Proxy(probe.rt, {
                get(target, prop, receiver) {
                    if (prop === "sessions") {
                        return gatedSessions;
                    }
                    return Reflect.get(target, prop, receiver);
                },
            }) as typeof rt;

            const scope = { projectId: projectId, sessionId: coldSessionId };
            const first = await loadStatsOrThrow(gatedRt, scope);
            assert.equal(first.estimated, true, "冷会话首帧应仍是估算档（前提）");
            assert.ok(
                configReads >= 2,
                "首帧读口应至少读过两次会话配置（前提）",
            );

            // 等判活那一次真的卡住（若投递路径改版导致判活不再读会话配置，
            // 这里会超时，随后「补读发生过」那条断言照样会红）。
            const judgeDeadline = Date.now() + 4000;
            while (configReads < 3 && Date.now() < judgeDeadline) {
                await new Promise((resolve) => setTimeout(resolve, 10));
            }
            assert.ok(configReads >= 3, "第二相投递的模型判活未发生（前提不成立）");

            // 此刻清掉会话级模型覆盖：解析链上 agent 也无 pin ⇒ 当下 savedModelId
            // 变空，与暖机用的那个比对不上 ⇒ 必须走补读，不能直接推旧模型的档。
            const cleared = await Sessions.setModelOverride({
                sessionId: coldSessionId,
                modelId: null,
            });
            assert.equal(cleared.ok, true);
            releaseJudge();

            // 补读发生 ⇒ build 又跑了一次（首帧 1 + 补读 1）。
            const readDeadline = Date.now() + 4000;
            while (probe.listCalls() < 2 && Date.now() < readDeadline) {
                await new Promise((resolve) => setTimeout(resolve, 25));
            }
            assert.equal(
                probe.listCalls(),
                2,
                "暖机期间换模型后必须补读一次（首帧 1 + 补读 1）",
            );
            // 补读落到「无模型早退」档（heuristic + estimated）⇒ 按闸如实不推，
            // chip 停在旧读数，不会被启发式档盖掉。
            await new Promise((resolve) => setTimeout(resolve, 200));
            assert.equal(
                pushed.length,
                0,
                "补读只拿到估算档时不该推（否则会用 gpt ≈ 盖掉精确标签）",
            );
        });
    });

    it("T-T9c: 无模型早退 ⇒ 真 cl100k 计数，而非 ceil(chars/3.35) 折算", async () => {
        sessionApiPromptTokenCache.clearAll();

        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        // 空白 agent 的系统提示词是空的，早退分支会数出 0——那样这条用例就什么也
        // 证不了。先给它塞一段中文正文（也就是最吃亏于字符折算的那类文本）。
        const chinese = "他把伞收了，窗外的雨顺着玻璃往下淌，街灯在水洼里碎成一片橙。".repeat(
            20,
        );

        // 先取同一 session 的**精确档**读数（gpt-4o → tiktoken 家族）作为参照：
        // 早退档与它编的是同一段序列化文本，差别只在「真分词器 vs 字符折算」。
        // 两阶段下首次调用是估算档（gpt ≈）并安排后台暖机——参照必须取暖机
        // 完成后的二次读（L1 命中精确档；cr-fix-spec-r2 s2/G-1），否则拿到的是
        // 估算值、「精确档参照」失真。
        const upserted = await AgentRegistry.upsert({
            agentId,
            definition: {
                name: "token-stats-agent",
                runtime: { maxSteps: 20 },
                prompts: { system: chinese, persist: [], dynamic: [] },
            },
        });
        assert.equal(upserted.ok, true);
        await loadStatsOrThrow(rt, {
            projectId,
            sessionId,
        });
        let precise: Awaited<ReturnType<typeof loadStatsOrThrow>> | null =
            null;
        for (let i = 0; i < 20 && precise == null; i++) {
            await new Promise((resolve) => setTimeout(resolve, 50));
            const next = await loadStatsOrThrow(rt, {
                projectId,
                sessionId,
            });
            if (next.counterKind === "tiktoken") {
                precise = next;
            }
        }
        assert.ok(precise != null, "暖机后应命中 L1 精确档作为参照");

        // 清掉会话级模型覆盖 + agent 无 model pin ⇒ 模型解析返回空
        // ⇒ 走「无模型早退」分支。
        const cleared = await Sessions.setModelOverride({
            sessionId,
            modelId: null,
        });
        assert.equal(cleared.ok, true);

        try {
            const stats = await loadStatsOrThrow(rt, {
                projectId,
                sessionId,
            });

            // 语义与 UI 文案不变：仍然是「本地计数 + heuristic 兜底档」→ 记号 gpt ≈。
            assert.equal(stats.source, "local");
            assert.equal(stats.counterKind, "heuristic");
            assert.equal(stats.estimated, true);
            assert.equal(stats.contextWindow, undefined);
            assert.match(stats.label, /^gpt ≈ \S+ tokens$/);
            assert.ok(stats.tokenCount > 0);

            // 读数本身已换成真分词器：同一段文本，真 cl100k 计数与精确档同量级（约 1:1）；
            // 字符折算对中文正文会压到 1/5 左右（cl100k 约 1.64 token/字符，即
            // ≈0.61 字符/token；折算用的 3.35 是英文口径），所以 2 倍这条线足以把两者
            // 分开——若有人把早退路径改回 `heuristic.countText`，本断言立刻红。
            assert.ok(
                stats.tokenCount > precise.tokenCount / 2,
                `早退读数 ${stats.tokenCount} 相对精确档 ${precise.tokenCount} 偏低，像是仍在字符折算`,
            );
        } finally {
            // 还原 agent 定义与会话模型覆盖，别把状态泄漏给其它用例。
            // 注意两点：① 不能拿 `get` 返回的 raw wire 直接回灌（那是带元信息的存储
            // 形态，upsert 会拒）；② `prompts.system` 要么不写、要么给非空串。
            const restoredAgent = await AgentRegistry.upsert({
                agentId,
                definition: {
                    name: "token-stats-agent",
                    runtime: { maxSteps: 20 },
                    prompts: { persist: [], dynamic: [] },
                },
            });
            assert.equal(
                restoredAgent.ok,
                true,
                restoredAgent.ok ? "" : restoredAgent.error.message,
            );
            const restored = await Sessions.setModelOverride({
                sessionId,
                modelId: savedModelId,
            });
            assert.equal(restored.ok, true);
        }
    });

    it("T-T10: services 层模块图零驱动包引用（只面对 manager / service 契约）", async () => {
        // 分词器收敛 Step 6 守卫：app 的 service 层不再 import 驱动包（EncodingCache
        // 等内部件随旧口退役；计数一律走 runtime.tokenCounters 的注册中心契约）。
        // 注册入口（TokenizerNodeRegister）只允许住在 runtime/connection 装配层，
        // 不在 services 目录的守卫范围内出现——直接整个目录禁掉。
        const servicesDir = new URL("../src/main/services/", import.meta.url);
        const files = (await readdir(servicesDir)).filter((f) => f.endsWith(".ts"));
        assert.ok(files.length > 0, "夹具自检：services 目录必须扫到源文件");
        for (const file of files) {
            const src = await readFile(new URL(file, servicesDir), "utf8");
            assert.equal(
                src.includes("@novel-master/tokenizer-driver-node"),
                false,
                `${file} 不得 import 驱动包（service 层只面对 manager / service 契约）`,
            );
        }
    });

    it("T-TL3: renderer 纯渲染 stats.label——X1 清零、无 ~ 拼装残留、UI 渲染口径一致", async () => {
        const src = await readFile(
            new URL(
                "../renderer/features/chat/SessionDetailDrawer.tsx",
                import.meta.url,
            ),
            "utf8",
        );
        // X1：renderer 不能直连 @novel-master/core（label 拼装已上移 main）。
        assert.equal(
            src.includes("@novel-master/core"),
            false,
            "SessionDetailDrawer 不应 import @novel-master/core（X1）",
        );
        // 旧「预估/~」体系清零：无 ~ 字面量、无本地拼装函数、无旧标签函数名。
        assert.equal(src.includes("~"), false, "SessionDetailDrawer 残留 ~ 拼装");
        assert.equal(
            src.includes("tokenCountLabel"),
            false,
            "本地拼装 tokenCountLabel 应已删除",
        );
        assert.equal(
            src.includes("formatTokenSourceLabel"),
            false,
            "旧 formatTokenSourceLabel 引用应已删除",
        );
        // UI 渲染口径：头部直接渲染 main 下发的 stats.label（渲染与下发一致）。
        assert.ok(
            src.includes("{tokenStats.label}"),
            "头部应直接渲染 stats.label",
        );
    });

    describe("T-TC6: 读口防抖（300ms trailing + 在途合并）", () => {
        const sleep = (ms: number) =>
            new Promise<void>((resolve) => setTimeout(resolve, ms));

        beforeEach(() => {
            sessionApiPromptTokenCache.clearAll();
            ChatPromptTokensService.resetDebounceForTests();
        });

        it("rapid 双触发（<300ms 窗口内）合并为一次底层计算", async () => {
            const rtR = await DesktopRuntimeSingleton.get();
            if (!rtR.ok) throw rtR.error;
            const rt = rtR.value;
            const scope = { projectId, sessionId };

            // 两个请求同帧连发（间隔远小于 300ms）：共享 trailing 窗口的同一次执行。
            const [a, b] = await Promise.all([
                loadStatsOrThrow(rt, scope),
                loadStatsOrThrow(rt, scope),
            ]);

            assert.equal(
                ChatPromptTokensService.debounceExecCountForTests(sessionId),
                1,
                "双触发应合并为一次底层计算",
            );
            // 合并的 caller 拿到同一份结果（读数一致，不出现两个口径）。
            assert.deepEqual(a, b);
            assert.equal(a.source, "local");
        });

        it("并发 5 触发在途合并为一次底层计算", async () => {
            const rtR = await DesktopRuntimeSingleton.get();
            if (!rtR.ok) throw rtR.error;
            const rt = rtR.value;
            const scope = { projectId, sessionId };

            const results = await Promise.all(
                Array.from({ length: 5 }, () => loadStatsOrThrow(rt, scope)),
            );

            assert.equal(
                ChatPromptTokensService.debounceExecCountForTests(sessionId),
                1,
                "并发 5 触发应合并为一次底层计算",
            );
            for (const stats of results) {
                assert.deepEqual(stats, results[0]);
            }
        });

        it("trailing：窗口内不执行，窗口过后必有最终一次计算，且不吞任何一击", async () => {
            const rtR = await DesktopRuntimeSingleton.get();
            if (!rtR.ok) throw rtR.error;
            const rt = rtR.value;
            const scope = { projectId, sessionId };

            // 单次触发：防抖是 trailing 而非 leading——窗口内（<300ms）不执行。
            const first = loadStatsOrThrow(rt, scope);
            await sleep(150);
            assert.equal(
                ChatPromptTokensService.debounceExecCountForTests(sessionId),
                0,
                "300ms 窗口内不应有底层计算（非 leading）",
            );
            // 窗口过后必须有最终一次计算（最终一致性：触发不悬挂）。
            const stats = await first;
            assert.equal(
                ChatPromptTokensService.debounceExecCountForTests(sessionId),
                1,
                "trailing 到期后必产生一次底层计算",
            );
            assert.equal(stats.source, "local");

            // 空闲后的再次触发不被吞：又产生一次计算（每一击最终都有计算）。
            await loadStatsOrThrow(rt, scope);
            assert.equal(
                ChatPromptTokensService.debounceExecCountForTests(sessionId),
                2,
                "第二次触发也必须产生一次底层计算",
            );
        });
    });

});

