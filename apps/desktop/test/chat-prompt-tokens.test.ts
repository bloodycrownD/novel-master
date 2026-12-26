/**
 * Desktop chat-prompt-tokens（单相读口）测试。
 *
 * - source 两档：无基线 ⇒ heuristic（记号「启发式 ≈」）；有带 usage 的助手基线
 *   消息 ⇒ provider（记号「服务商 =」，读数 ≥ 基线归一输入 token）；
 * - label 由 main 的 buildTokenStats 经 core TokenFormat 单源拼装，与重算一致；
 *   rates 九桶权重随响应下发（renderer 流式增量估算的输入）；
 * - T-DS3：一次读口一次返回（无暖机、无二次推送）；run 终态后仍推一拍，恰好一次；
 * - T-DA1：run 在途 ⇒ 读口弃权回 null（shouldBail 沿 IPC 读口透传的守护，service 与 IPC 两跳）；
 * - T-T10：主进程源码零驱动包引用（注册入口随分词器退役，services 目录一并守）；
 * - T-TL3：renderer 纯渲染 stats.label——X1 清零、无 ~ 拼装残留、UI 渲染口径一致。
 */
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { after, before, describe, it } from "node:test";
import type { WebContents } from "electron";
import type { AgentTurnService } from "@novel-master/core/service/agent";
import { TokenFormat } from "@novel-master/core/common";
import {
    IPC_CHANNELS,
    type PromptChatTokenStatsResponse,
    type PromptChatTokenUpdatedPayload,
    type PromptScopeRequest,
} from "../shared/ipc-types.js";
import { DesktopRuntimeSingleton } from "../src/main/runtime/desktop-runtime-singleton.js";
import type { DesktopNovelMasterRuntime } from "../src/main/runtime/desktop-runtime-singleton.js";
import { Agent } from "../src/main/ipc/handlers/agent.js";
import { Prompt } from "../src/main/ipc/handlers/prompt.js";
import { Messages } from "../src/main/ipc/handlers/messages.js";
import { Projects } from "../src/main/ipc/handlers/projects.js";
import { Providers } from "../src/main/ipc/handlers/providers.js";
import { Sessions } from "../src/main/ipc/handlers/sessions.js";
import { PromptChatTokenUpdatedForwarder } from "../src/main/ipc/forward-prompt-chat-token-updated.js";
import { ChatPromptTokensService } from "../src/main/services/chat-prompt-tokens.service.js";
import { createBlankAgent } from "./agent-blank-fixture.js";
import {
    setupDesktopDbTestEnv,
    teardownDesktopDbTestEnv,
} from "./desktop-db-test-env.js";

/** 九桶名单（与 core/镜像件一致；rates 键集断言用）。 */
const BUCKETS = ["han", "latin", "digit", "hangul", "cyrillic", "emoji", "other", "message", "image"] as const;

/**
 * 错误通道迁移四期：读口已知失败沿 `Result` 上行，本套件只走成功路径——
 * err 直接炸出（红即修复信号），value 的 null 哨兵（弃权）交由各用例自判；
 * 弃权路径（run 在途）由 T-DA1 用例单独守护，不经本 helper。
 */
async function loadStatsOrThrow(
    ...args: Parameters<typeof ChatPromptTokensService.load>
): Promise<PromptChatTokenStatsResponse> {
    const stats = await ChatPromptTokensService.load(...args);
    if (!stats.ok) throw stats.error;
    if (stats.value == null) throw new Error("期望非 null stats（本套件不走弃权路径）");
    return stats.value;
}

/** 直接落一条带 usage 的助手消息（服务商基线；role/hidden/model_name/prompt_tokens 是基线查询的判据列）。 */
async function insertUsageAnchor(rt: DesktopNovelMasterRuntime, sessionId: string, vendorModelId: string, seq: number, promptTokens: number): Promise<void> {
    await rt.conn.execute(
        "INSERT INTO chat_message (id, session_id, seq, role, content_json, provider, created_at_ms, hidden, attachments_json, prompt_tokens, completion_tokens, total_tokens, cache_read_tokens, cache_creation_tokens, model_name, first_token_ms, duration_ms, extra_json) VALUES (?, ?, ?, ?, ?, NULL, ?, 0, NULL, ?, 0, ?, NULL, NULL, ?, NULL, NULL, NULL)",
        [`anchor-${sessionId}-${seq}`, sessionId, seq, "assistant", JSON.stringify({ blocks: [{ type: "text", text: "anchor" }] }), Date.now(), promptTokens, promptTokens, vendorModelId],
    );
}

/**
 * 把某 session 伪造成「run 在途」，返回释放函数（还原真服务）。
 *
 * 判活源写死 `rt.agentTurn.isRunActive(sessionId)`（abort registry 随裁决②收回
 * core 服务内部，desktop 侧没有可写的影子），所以替身立在 runtime 边界：把
 * `agentTurn` 包一层 Proxy，本 sessionId 的 `isRunActive` 恒真、其余成员原样
 * 转调真服务——这正是读口与 IPC handler 都要经过的那一面。不用
 * `registerTrackedRunForTests` 伪造：判活源不走 desktop 的 refcount 影子，
 * 登记了也不算在途。
 */
async function registerRunInFlight(id: string): Promise<() => void> {
    const rtR = await DesktopRuntimeSingleton.get();
    if (!rtR.ok) throw rtR.error;
    const rt = rtR.value;
    const realTurn = rt.agentTurn;
    const fakeTurn = new Proxy(realTurn, {
        get(target, prop, receiver) {
            if (prop === "isRunActive") {
                return (sessionId: string): boolean => (sessionId === id ? true : target.isRunActive(sessionId));
            }
            return Reflect.get(target, prop, receiver);
        },
    });
    (rt as { agentTurn: AgentTurnService }).agentTurn = fakeTurn;
    return () => {
        (rt as { agentTurn: AgentTurnService }).agentTurn = realTurn;
    };
}

describe("chat-prompt-tokens.service（单相读口）", () => {
    let tempDir: string;
    let projectId: string;
    let sessionId: string;
    /** workspace 当前模型的 vendorModelId：基线行的 model_name 判据值。 */
    let vendorModelId: string;
    /** run 终态推送（main → renderer）的捕获：main.ts 的窗口解析器在测试里换成假 webContents。 */
    const pushed: PromptChatTokenUpdatedPayload[] = [];

    /** 等某会话的终态推送（带超时，避免用例悬挂）。 */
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
        const agent = await createBlankAgent();
        assert.equal(agent.ok, true);
        if (!agent.ok) {
            return;
        }
        const setAgent = await Agent.setCurrent({ agentId: agent.data.agentId });
        assert.equal(setAgent.ok, true);
        if (!setAgent.ok) {
            return;
        }

        // 新 core 下 models.save 会校验 provider 存在，先注册一个 openai 协议网关，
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
        const saved = await rt.models.insert({
            providerId: provider.data.providerId,
            vendorModelId: "gpt-4o",
        });
        // 四期签名：save 沿 Result 回传，解包取实体。
        if (!saved.ok) throw saved.error;
        await rt.state.setCurrentModelId(saved.value.id);
        vendorModelId = saved.value.vendorModelId;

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
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("无基线 ⇒ 单相启发式估算（source=heuristic、label 记号「启发式 ≈」、rates 九桶随响应下发）", async () => {
        const appended = await Messages.append({
            sessionId,
            role: "user",
            text: "他把伞收了，窗外的雨顺着玻璃往下淌，街灯在水洼里碎成一片橙。".repeat(6),
        });
        assert.equal(appended.ok, true, appended.ok ? "" : appended.error.message);

        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const stats = await loadStatsOrThrow(rt, { projectId, sessionId });

        // 单相：一次读口一次返回，读数即终值（无 estimated/counterKind 维度）。
        assert.equal(stats.source, "heuristic");
        assert.ok(stats.tokenCount > 0);
        assert.deepEqual(Object.keys(stats.rates).sort(), [...BUCKETS].sort());
        for (const bucket of BUCKETS) {
            assert.ok(Number.isFinite(stats.rates[bucket]), `rates.${bucket} 应是有限数`);
        }

        // T-TL3 对拍：main 下发的 label 与 core 单源（badge + 拼装）重算完全一致。
        const expected = TokenFormat.contextUsageLabel(stats.tokenCount, stats.contextWindow, TokenFormat.sourceBadge(stats.source));
        assert.equal(stats.label, expected);
        assert.match(stats.label, /^启发式 ≈ /);
    });

    it("IPC handler 一跳：chatTokenLabel 直达读口（一次返回，无二次推送）", async () => {
        pushed.length = 0;
        const scope: PromptScopeRequest = { projectId, sessionId };
        const res = await Prompt.chatTokenLabel(scope);
        assert.equal(res.ok, true);
        if (!res.ok) {
            return;
        }
        assert.ok(res.data != null, "无 run 在途、无弃权 ⇒ 读数非 null");
        assert.equal(res.data.source, "heuristic");
        // 读口本身不推送（推送只挂 run 终态钩子）。
        await new Promise((resolve) => setTimeout(resolve, 150));
        assert.equal(pushed.length, 0, "常规读口不该触发推送（单相，无暖机升级）");
    });

    it("有服务商基线 ⇒ source=provider（读数 ≥ 基线归一输入 token，label 记号「服务商 =」）", async () => {
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        // 基线：seq 高于现有可见消息的助手行，带 24k 归一输入 token、model_name 匹配当前模型。
        await insertUsageAnchor(rt, sessionId, vendorModelId, 1000, 24_000);

        const stats = await loadStatsOrThrow(rt, { projectId, sessionId });
        assert.equal(stats.source, "provider");
        assert.ok(stats.tokenCount >= 24_000, `服务商档读数应 ≥ 基线输入 token（实际 ${stats.tokenCount}）`);

        const expected = TokenFormat.contextUsageLabel(stats.tokenCount, stats.contextWindow, TokenFormat.sourceBadge(stats.source));
        assert.equal(stats.label, expected);
        assert.match(stats.label, /^服务商 = /);
    });

    it("T-DA1: run 在途 ⇒ 读口弃权 null（shouldBail 沿读口透传，service 与 IPC 两跳同断言）", async () => {
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const scope: PromptScopeRequest = { projectId, sessionId };
        const release = await registerRunInFlight(sessionId);
        try {
            // 腿一：service 层——shouldBail 接线被删则 estimateSession 正常装配返回非 null，本断言即红。
            const stats = await ChatPromptTokensService.load(rt, scope);
            assert.equal(stats.ok, true, "弃权不是错误：应沿 ok:true 回 null");
            if (!stats.ok) {
                return;
            }
            assert.equal(stats.value, null, "run 在途 ⇒ 读口弃权 null（caller 保留旧标签）");

            // 腿二：IPC 层——{ok:true, data:null}，不是失败、也不是 0 值。
            const res = await Prompt.chatTokenLabel(scope);
            assert.equal(res.ok, true);
            if (!res.ok) {
                return;
            }
            assert.equal(res.data, null, "IPC 层回 data:null（null 是数据不是错误）");
        } finally {
            release();
        }
    });

    it("T-DS3: run 终态后补推一拍，恰好一次", async () => {
        pushed.length = 0;
        // 补推只认 desktop 登记过的主 run（子 run 终态过滤），先把 run 登记进来。
        Agent.registerTrackedRunForTests(sessionId, "run-finished-tokens");
        Agent.onCoreRunFinished({
            sessionId,
            projectId,
            runId: "run-finished-tokens",
            stopReason: "completed",
        });

        const hit = await waitForPush(sessionId);
        assert.ok(hit != null, "run 终态后应补推一拍现值");
        // 补推读的是「现值」：本用例排在 provider 基线用例之后，会话已带 usage 基线 ⇒ provider 档。
        assert.equal(hit.stats.source, "provider");
        assert.ok(typeof hit.stats.label === "string" && hit.stats.label.length > 0);
        // 恰好一次：再等一拍，不该冒出第二轮（无暖机、无升级轮）。
        await new Promise((resolve) => setTimeout(resolve, 300));
        assert.equal(pushed.filter((p) => p.sessionId === sessionId).length, 1, "终态只补一拍");
    });

    it("T-T10: 主进程源码零驱动包引用（注册入口随分词器退役）", async () => {
        // 分词器已整体退役：src/main 任何文件（含 runtime 装配层）都不得 import 驱动包。
        const mainDir = new URL("../src/main/", import.meta.url);
        const files: string[] = [];
        async function walk(dir: URL): Promise<void> {
            for (const entry of await readdir(dir, { withFileTypes: true })) {
                if (entry.isDirectory()) {
                    await walk(new URL(`${entry.name}/`, dir));
                } else if (entry.isFile() && entry.name.endsWith(".ts")) {
                    files.push(entry.name);
                    const src = await readFile(new URL(entry.name, dir), "utf8");
                    assert.equal(
                        src.includes("@novel-master/tokenizer-driver-node"),
                        false,
                        `${entry.name} 不得 import 驱动包（分词器已退役）`,
                    );
                }
            }
        }
        await walk(mainDir);
        assert.ok(files.length > 0, "夹具自检：src/main 目录必须扫到源文件");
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

});
