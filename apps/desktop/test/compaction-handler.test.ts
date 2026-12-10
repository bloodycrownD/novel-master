/**
 * Manual 压缩 IPC 测试：handleCompactionManual 调 runCompaction 后的行为。
 *
 * T-IPC1R（原 T-IPC1 反转）：runCompaction 以 `trigger:"manual"` 成功后**清掉**
 * 预置的 session kkv（file_cache / rule_snapshot 都空——手动压缩是用户主动的
 * 重整意图，下一次拼提示词时 workplace 块按当前工作区重评估；自动压缩才不清），
 * 保留 user_vfs_pending，并调 refreshComposerStatusAfterFloorOrCompaction。
 * 该函数最终经 ComposerAttachmentsSuggestForwarder 向 renderer 广播
 * COMPOSER_ATTACHMENTS_SUGGEST，用 ComposerAttachmentsSuggestForwarder.setTarget 注入假 webContents
 * 捕获 send，即可观测调用是否发生（与同目录其他测试同范式）。
 *
 * T-CR6：run 在途时手动压缩被拦。注入方式是向 `rt.agentAbortRegistry` 真注册一个
 * controller（`isDesktopSessionRunInFlight` 的判定源；desktop 测试运行器未开
 * `--experimental-test-module-mocks`，**不能用 mock.module**，先例见
 * chat-prompt-tokens-run-suppression.test.ts 的 registerRunInFlight）。
 * 断言走副作用代理（拦下时 runCompaction 压根没跑）：composer 广播 0 次 +
 * 两域 listKeys 与触发前一致。
 *
 * T-CR5：原测 condition 压缩走 eventOrchestrator.emit 的旧路径（Step 9 已删该装配）。
 * Step 20 改为测 runCompaction：验证「无预置 kkv」的干净 session 下再次调
 * handleCompactionManual（内部走 runCompaction）仍返回 data.ok=true 并触发 composer 广播——
 * 覆盖了 T-IPC1R（预置了 kkv）未验证的维度，即 runCompaction 对空 kkv 的容错。
 *
 * T-IPC2（2026-10-07 反转）：手动压缩 IPC 成功返回**不依赖也不触发**显式暖机
 * ——与置位同路径（handleMessagesSetFloor），核心操作落库即返回，token 读数
 * 交给 renderer chip 的常规两阶段刷新（估算首帧 + 后台精确升级）自然跟进。
 * 旧实现（IPC 返回前 await 显式精确暖机）在 v1.5.39 手动压缩
 * 清 rule_snapshot + file_cache 两域后变成全量冷组装、挡在 IPC 前造成卡顿，
 * 故删除（跳变口径由用户重新拍板放宽）。用例钉住：IPC 返回 ok 且没有任何
 * warm 相关推送，读数仍走常规刷新路径升级到精确档。
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import {
    promptWholeCache,
    sessionApiPromptTokenCache,
} from "./core-shim.js";
// session kkv 三域（file_cache / rule_snapshot / user_vfs_pending）的读写口随
// service-rules 裁决②撤出 runtime 契约：测试按「测试一律直调装配落点」的口径
// 经 conn 现造（形态对齐 core-shim 的 dist 深文件直连）。
import { createSessionKkvService } from "../../../packages/core/dist/internal/domain/repo/session-kkv/create-session-kkv-service.js";
import { DesktopRuntimeSingleton } from "../src/main/runtime/desktop-runtime-singleton.js";
import { CompactionIpc } from "../src/main/ipc/handlers/compaction.js";
import { Messages } from "../src/main/ipc/handlers/messages.js";
import { Projects } from "../src/main/ipc/handlers/projects.js";
import { Providers } from "../src/main/ipc/handlers/providers.js";
import { AgentRegistry } from "../src/main/ipc/handlers/agent-registry.js";
import { Agent } from "../src/main/ipc/handlers/agent.js";
import { Sessions } from "../src/main/ipc/handlers/sessions.js";
import {
    IPC_CHANNELS,
    type PromptChatTokenUpdatedPayload,
} from "../shared/ipc-types.js";
import { ComposerAttachmentsSuggestForwarder } from "../src/main/ipc/forward-composer-attachments-suggest.js";
import { PromptChatTokenUpdatedForwarder } from "../src/main/ipc/forward-prompt-chat-token-updated.js";
import { ChatPromptTokensService } from "../src/main/services/chat-prompt-tokens.service.js";
import {
    setupDesktopDbTestEnv,
    teardownDesktopDbTestEnv,
} from "./desktop-db-test-env.js";

describe("handleCompactionManual", () => {
    let tempDir: string;
    let projectId: string;
    let sessionId: string;

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-desktop-compaction-"));

        const project = await Projects.create({ name: "compaction-ipc" });
        assert.equal(project.ok, true);
        if (!project.ok) {
            return;
        }
        projectId = project.data.id;

        // 新 core 下 session 创建要求 workspace 已配置 agent。
        const blank = await AgentRegistry.createBlank();
        assert.equal(blank.ok, true);
        if (blank.ok) {
            await Agent.setCurrent({ agentId: blank.data.agentId });
        }

        const session = await Sessions.create({
            projectId,
            title: "compaction-session",
        });
        assert.equal(session.ok, true);
        if (!session.ok) {
            return;
        }
        sessionId = session.data.id;

        await Messages.append({ sessionId, role: "user", text: "u1" });
        await Messages.append({ sessionId, role: "assistant", text: "a1" });
        await Messages.append({ sessionId, role: "user", text: "u2" });
    });

    after(async () => {
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("T-IPC1R: manual 压缩（trigger:manual）成功后清 file_cache / rule_snapshot，保留 pending", async () => {
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const sessionKkv = createSessionKkvService(rt.conn);
        const pendingJson = JSON.stringify([
            {
                actionXml: '<action name="mkdir"><path>/keep</path></action>',
                tools: [{ id: "t1", name: "vfs_mkdir" }],
                createdAtMs: 1,
            },
        ]);
        await sessionKkv.set(
            sessionId,
            "file_cache",
            "full:/a.md",
            JSON.stringify({ body: "x", mtimeMs: 1 }),
        );
        await sessionKkv.set(sessionId, "rule_snapshot", "canon", "[]");
        await sessionKkv.set(
            sessionId,
            "user_vfs_pending",
            "queue",
            pendingJson,
        );

        // 入口传了 trigger:"manual"，runCompaction 成功后清两域。
        assert.deepEqual(await sessionKkv.listKeys(sessionId, "file_cache"), [
            "full:/a.md",
        ]);
        assert.deepEqual(await sessionKkv.listKeys(sessionId, "rule_snapshot"), [
            "canon",
        ]);

        // SPEC L274：runCompaction 成功后调 refreshComposerStatusAfterFloorOrCompaction，
        // 该函数最终经 ComposerAttachmentsSuggestForwarder 向 renderer 广播
        // COMPOSER_ATTACHMENTS_SUGGEST。注入假 webContents 捕获 send（与同目录
        // notify-composer-status-after-kkv-clear.test.ts 同范式）。
        const sent: Array<{ channel: string; payload: unknown }> = [];
        ComposerAttachmentsSuggestForwarder.setTarget(() => {
            return {
                send(channel: string, payload: unknown) {
                    sent.push({ channel, payload });
                },
            } as never;
        });

        const result = await CompactionIpc.handleManual({ projectId, sessionId });
        assert.equal(result.ok, true);
        // 手动压缩是用户主动的「重整 + 刷新」意图：按内容寻址的 file_cache 与
        // workplace 规则快照一并作废，下一次拼提示词（发送或预览）时 workplace
        // 块按当前工作区重评估（新文件进清单、正文重读）。
        assert.deepEqual(
            await sessionKkv.listKeys(sessionId, "file_cache"),
            [],
            "手动压缩应清空 file_cache（workplace 刷新前置）",
        );
        assert.deepEqual(
            await sessionKkv.listKeys(sessionId, "rule_snapshot"),
            [],
            "手动压缩应清空 rule_snapshot（workplace 规则重评估前置）",
        );
        // user_vfs_pending 不在清理范围内：它是待执行的写盘动作队列，与
        // workplace 刷新正交。
        assert.equal(
            await sessionKkv.get(sessionId, "user_vfs_pending", "queue"),
            pendingJson,
        );

        // refreshComposerStatusAfterFloorOrCompaction 被调用：发出一次 COMPOSER_ATTACHMENTS_SUGGEST，
        // payload 携带本次 sessionId。
        const composerBroadcasts = sent.filter(
            (s) => s.channel === IPC_CHANNELS.COMPOSER_ATTACHMENTS_SUGGEST,
        );
        assert.equal(
            composerBroadcasts.length,
            1,
            "refreshComposerStatusAfterFloorOrCompaction should broadcast exactly once after successful runCompaction",
        );
        assert.deepEqual(composerBroadcasts[0]?.payload, {
            sessionId,
            attachments: [],
        });

        ComposerAttachmentsSuggestForwarder.setTarget(() => undefined);
    });

    /**
   * T-CR6：run 在途时手动压缩被 main 侧门禁拦下。
   *
   * 为什么注入 agent 门面真态而不是 mock 掉 runCompaction：desktop 测试
   * 运行器没开 `--experimental-test-module-mocks`，`mock.module` 不可用；判活源
   * 写死 `rt.agentTurn.isRunActive(sessionId)`（R14 后 abort 登记表收进 core
   * 服务内部，desktop 侧没有可写的影子）——只能发起一个**真实的** agent turn
   * 让 core 自己登记：`run` 在入口同步段登记 controller，随后前奏要经
   * backfill / resolve-agent 两道 await 才会以 AGENT_MESSAGE_EMPTY 失败，
   * 而门禁检查的续体排在这两道 await 之间，检查时必为在途。
   *
   * 断言走**副作用代理**（拦下时 runCompaction 压根没被调用，spy 本体做不到）：
   * ①返回 error 形态（`IpcResult` 既有失败分支，无 data 层 reason 字段）；
   * ②composer 广播 0 次；③两域 listKeys 与触发前逐字相同——先预置各一键，
   * 防「空对空恒真」。
   */
    it("T-CR6: run 在途时手动压缩被拦（AGENT_RUN_IN_FLIGHT），不广播不清理", async () => {
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const sessionKkv = createSessionKkvService(rt.conn);

        // 独立会话：不污染 T-CR5「无预置 kkv」的干净前提（同 T-IPC2 的做法）。
        const session = await Sessions.create({
            projectId,
            title: "compaction-run-in-flight",
        });
        assert.equal(session.ok, true, session.ok ? "" : session.error.message);
        if (!session.ok) {
            return;
        }
        const cr6SessionId = session.data.id;

        // 预置：先让两域非空，拦截后必须原样保留。
        await sessionKkv.set(
            cr6SessionId,
            "file_cache",
            "full:/cr6.md",
            JSON.stringify({ body: "y", mtimeMs: 2 }),
        );
        await sessionKkv.set(
            cr6SessionId,
            "rule_snapshot",
            "canon-cr6",
            "[]",
        );

        const sent: Array<{ channel: string; payload: unknown }> = [];
        ComposerAttachmentsSuggestForwarder.setTarget(() => {
            return {
                send(channel: string, payload: unknown) {
                    sent.push({ channel, payload });
                },
            } as never;
        });

        // 伪造成「run 在途」：发起一个真实的 agent turn（空输入 ⇒ 前奏在
        // resolve-agent 之后以 AGENT_MESSAGE_EMPTY 收场，不写任何消息）。
        // 登记（abort registry）发生在 run 入口同步段，门禁检查排在前奏收尾之前。
        const fakeRun = rt.agentTurn.run({ projectId, sessionId: cr6SessionId }, "");

        try {
            const result = await CompactionIpc.handleManual({
                projectId,
                sessionId: cr6SessionId,
            });
            assert.equal(result.ok, false);
            assert.equal(
                result.ok ? undefined : result.error.code,
                "AGENT_RUN_IN_FLIGHT",
            );
            assert.equal(
                result.ok ? undefined : result.error.message,
                "Agent 运行中无法压缩",
            );

            const composerBroadcasts = sent.filter(
                (s) => s.channel === IPC_CHANNELS.COMPOSER_ATTACHMENTS_SUGGEST,
            );
            assert.equal(
                composerBroadcasts.length,
                0,
                "被拦下时不得进入 runCompaction 成功分支，故不应广播 composer 状态",
            );

            assert.deepEqual(
                await sessionKkv.listKeys(cr6SessionId, "file_cache"),
                ["full:/cr6.md"],
                "被拦下时不得清 file_cache",
            );
            assert.deepEqual(
                await sessionKkv.listKeys(cr6SessionId, "rule_snapshot"),
                ["canon-cr6"],
                "被拦下时不得清 rule_snapshot",
            );
        } finally {
            // 等 fake run 收尾（AGENT_MESSAGE_EMPTY 沿 Result.err 回传，异常通道只
            // 在前奏未知抛错时出现——那时让测试红比吞掉诚实）。
            await fakeRun;
            ComposerAttachmentsSuggestForwarder.setTarget(() => undefined);
        }
    });

    // T-CR5：原测 condition 压缩走 eventOrchestrator.emit（Step 9 已删），
    // Step 20 改为测 runCompaction 对「无预置 kkv」的干净 session 的容错。
    // T-IPC1R 预置了 file_cache / rule_snapshot / user_vfs_pending；本用例不预置，
    // 验证 runCompaction 在 kkv 空时仍返回 ok:true 并触发 composer 广播。
    //
    // 注意：core 侧 run-compaction.test.ts 已覆盖 runCompaction 的成败两路；
    // 本用例聚焦 IPC 层 handleCompactionManual → runCompaction → notify 的链路。
    it("T-CR5: 无预置 kkv 时 runCompaction 仍返回 ok 并触发 composer 广播", async () => {
        const sent: Array<{ channel: string; payload: unknown }> = [];
        ComposerAttachmentsSuggestForwarder.setTarget(() => {
            return {
                send(channel: string, payload: unknown) {
                    sent.push({ channel, payload });
                },
            } as never;
        });

        const result = await CompactionIpc.handleManual({ projectId, sessionId });
        assert.equal(result.ok, true);
        assert.equal(
            result.data?.ok,
            true,
            "data.ok 应透传 runCompaction 的 true（kkv 空 不影响成败）",
        );

        // 成功路径仍广播一次 COMPOSER_ATTACHMENTS_SUGGEST（与 T-IPC1 同口径）。
        const composerBroadcasts = sent.filter(
            (s) => s.channel === IPC_CHANNELS.COMPOSER_ATTACHMENTS_SUGGEST,
        );
        assert.equal(
            composerBroadcasts.length,
            1,
            "runCompaction 成功时应广播一次 COMPOSER_ATTACHMENTS_SUGGEST",
        );

        ComposerAttachmentsSuggestForwarder.setTarget(() => undefined);
    });

    /**
   * T-IPC2（2026-10-07 反转）：压缩 IPC 成功返回**不依赖也不触发**显式暖机。
   *
   * 口径与置位同路径（handleMessagesSetFloor）：核心操作落库即返回，token 读数
   * 交给 renderer chip 的常规两阶段刷新（估算首帧 + 后台精确升级）自然跟进。
   * 旧实现（IPC 返回前 await 显式精确暖机）在
   * v1.5.39 手动压缩清两域后变成全量冷组装、挡在 IPC 前造成卡顿，故删除；
   * 跳变/短暂旧值已被用户重新拍板接受。
   *
   * 判据：① IPC 返回 ok；② 返回那一刻、以及一个完整防抖窗口内都没有任何
   * PROMPT_CHAT_TOKEN_UPDATED 推送（显式暖机若复活，这条会红）；③ 紧随其后的
   * 常规读口首帧如实回落估算档（L1 没被压缩路径提前写热），再由读口自己的
   * 后台暖机推送精确档——这正是「交给常规刷新自然跟进」的形态。
   */
    it("T-IPC2: 压缩 IPC 成功返回不依赖也不触发显式暖机（读数交给常规刷新）", async () => {
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;

        // 与旧用例同款前提：现搭一个 gpt-4o 模型 + 独立会话，构造「本该有精确档」
        // 的场景——没有可用模型时压根没有精确档，「没有推送」的断言会失去牙齿。
        const provider = await Providers.create({
            protocol: "openai",
            baseUrl: "https://api.openai.com/v1",
            displayName: "openai-compaction-nowarm",
            apiKey: "sk-test",
        });
        assert.equal(provider.ok, true, provider.ok ? "" : provider.error.message);
        if (!provider.ok) {
            return;
        }
        const saved = await rt.providerModels.save(
            provider.data.providerId,
            "gpt-4o",
        );
        // 四期签名：save 沿 Result 回传，解包取实体。
        if (!saved.ok) throw saved.error;
        await rt.state.setCurrentModelId(saved.value.id);

        const project = await Projects.create({
            name: "compaction-nowarm-ipc",
        });
        assert.equal(project.ok, true);
        if (!project.ok) {
            return;
        }
        const session = await Sessions.create({
            projectId: project.data.id,
            title: "compaction-nowarm",
        });
        assert.equal(session.ok, true);
        if (!session.ok) {
            return;
        }
        const scope = { projectId: project.data.id, sessionId: session.data.id };
        await Messages.append({
            sessionId: scope.sessionId,
            role: "user",
            text: "他把伞收了，窗外的雨顺着玻璃往下淌，街灯在水洼里碎成一片橙。".repeat(
                8,
            ),
        });

        // L1 冷 + 无 API 基线：显式暖机若还在，它必须在这里写热 L1 并推送。
        sessionApiPromptTokenCache.clearAll();
        promptWholeCache.clearForTests();

        const pushed: PromptChatTokenUpdatedPayload[] = [];
        PromptChatTokenUpdatedForwarder.setTarget(
            () =>
                ({
                    send: (channel: string, payload: unknown) => {
                        if (channel === IPC_CHANNELS.PROMPT_CHAT_TOKEN_UPDATED) {
                            pushed.push(payload as PromptChatTokenUpdatedPayload);
                        }
                    },
                }) as never,
        );

        try {
            const result = await CompactionIpc.handleManual(scope);
            assert.equal(result.ok, true);
            assert.equal(result.data?.ok, true);

            // 判据②a：IPC 返回那一刻没有任何推送（旧实现在这里必然已推送）。
            assert.equal(
                pushed.length,
                0,
                "压缩 IPC 成功返回不该触发显式暖机（返回前推送即旧实现复活）",
            );
            // 判据②b：一个完整防抖窗口之后再确认一次——顺带挡住 fire-and-forget
            // 形态的暖机（它会在返回后偷偷补推）。
            await new Promise((resolve) => setTimeout(resolve, 450));
            assert.equal(
                pushed.length,
                0,
                "压缩 IPC 返回后也不该有暖机推送（fire-and-forget 形态同样不许）",
            );

            // 判据③：常规读口首帧如实回落估算档（L1 没被压缩路径写热）。
            const firstFrame = await ChatPromptTokensService.load(rt, scope);
            if (!firstFrame.ok) throw firstFrame.error;
            assert.equal(
                firstFrame.value?.estimated,
                true,
                "压缩后常规读口首帧应回落估算档（压缩路径不该预写 L1）",
            );

            // 随后由读口自己的后台暖机自然升级到精确档（读数不时间敏感，晚一拍可接受）。
            const deadline = Date.now() + 4000;
            let upgraded: PromptChatTokenUpdatedPayload | undefined;
            while (upgraded == null && Date.now() < deadline) {
                upgraded = pushed.find((p) => p.sessionId === scope.sessionId);
                if (upgraded == null) {
                    await new Promise((resolve) => setTimeout(resolve, 25));
                }
            }
            assert.ok(
                upgraded != null,
                "常规读口应自然升级到精确档（后台暖机推送）",
            );
            assert.equal(upgraded.stats.estimated, false);
            assert.equal(upgraded.stats.counterKind, "tiktoken");
        } finally {
            PromptChatTokenUpdatedForwarder.setTarget(() => undefined);
        }
    });

});
