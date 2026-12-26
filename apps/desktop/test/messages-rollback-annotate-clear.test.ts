/**
 * T-UO4：Desktop main handleMessagesRollback — 草稿存储按锚点角色处理（R20：
 * rewind 清空该会话草稿、undo-send 未发送草稿保留 + 锚点附件恢复并存），
 * 两种模式均推 COMPOSER_ATTACHMENTS_SUGGEST 空。
 */
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { NovelMasterChatMessage, TextBlocks } from "@novel-master/core/model/message";
import { CoreServices } from "@novel-master/core/registry";

// 对象装配改道：原模块级单例 annotateDraftService 出口已删（方案「行名」表），行名 annotateDraft（常驻行），经登记表取。
const annotateDraftService = CoreServices.get("annotateDraftService");
import { IPC_CHANNELS } from "../shared/ipc-types.js";
import { ComposerAttachmentsSuggestForwarder } from "../src/main/ipc/forward-composer-attachments-suggest.js";
import { Messages } from "../src/main/ipc/handlers/messages.js";
import { Projects } from "../src/main/ipc/handlers/projects.js";
import { createBlankAgent } from "./agent-blank-fixture.js";
import { Agent } from "../src/main/ipc/handlers/agent.js";
import { Sessions } from "../src/main/ipc/handlers/sessions.js";
import { DesktopRuntimeSingleton } from "../src/main/runtime/desktop-runtime-singleton.js";
import {
    setupDesktopDbTestEnv,
    teardownDesktopDbTestEnv,
} from "./desktop-db-test-env.js";

describe("handleMessagesRollback (T-UO4 / D8)", () => {
    let tempDir: string;
    let projectId: string;

    beforeEach(() => {
        annotateDraftService.resetForTests();
    });

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-desktop-rollback-uol-"));
        const project = await Projects.create({ name: "rollback-uol" });
        assert.equal(project.ok, true);
        if (!project.ok) {
            return;
        }
        projectId = project.data.id;

        // 新 core 下 session 创建要求 workspace 已配置 agent。
        const blank = await createBlankAgent();
        assert.equal(blank.ok, true);
        if (blank.ok) {
            await Agent.setCurrent({ agentId: blank.data.agentId });
        }
    });

    after(async () => {
        await teardownDesktopDbTestEnv(tempDir);
    });

    async function createSession(title: string): Promise<string> {
        const session = await Sessions.create({ projectId, title });
        assert.equal(session.ok, true);
        if (!session.ok) {
            throw new Error("failed to create session");
        }
        return session.data.id;
    }

    it("T-UO4 undo_send: rollback 后未发送草稿保留、锚点附件草稿恢复并存（R20），COMPOSER_ATTACHMENTS_SUGGEST 推空", async () => {
        const sessionId = await createSession("undo-send");
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const annotateActionXml =
            '<action name="annotate">\n{"path":"/a.md","originalText":"原文","userAnnotation":"批一下"}\n</action>';
        // 错误通道迁移二期后 messages.append 走 Result，解包取消息。
        const appended = await rt.messages.append(
            sessionId,
            NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("请看看")).attachments([
                {
                    name: "/a.md",
                    source: "user_ops",
                    type: "text",
                    content: annotateActionXml,
                    path: "/a.md",
                    action: "annotate",
                },
            ]).build(),
        );
        if (!appended.ok) throw appended.error;
        const msg = appended.value;

        // main 进程预置一条未发送批注草稿（renderer 侧另有独立 store，此处只验 main 半边）
        annotateDraftService.add(sessionId, {
            id: "a-unsent",
            path: "/keep.md",
            originalText: "foo",
            userAnnotation: "note",
        });
        assert.equal(annotateDraftService.list(sessionId).length, 1);

        const sent: Array<{ channel: string; payload: unknown }> = [];
        ComposerAttachmentsSuggestForwarder.setTarget(() => {
            return {
                send(channel: string, payload: unknown) {
                    sent.push({ channel, payload });
                },
            } as never;
        });

        const result = await Messages.rollback({
            projectId,
            sessionId,
            messageId: msg.id,
            mode: "undo-send",
            skipVfsReconcile: true,
        });
        assert.equal(result.ok, true);

        // R20 合并成员后 undo-send 的草稿口径与 rewind 相反：不清空——未发送草稿
        // 保留 + 锚点附件反投影恢复并存（与 core 侧 T-UD1 随迁断言同口径）。
        const drafts = annotateDraftService.list(sessionId);
        assert.equal(drafts.length, 2, "未发送草稿与恢复草稿并存");
        assert.ok(drafts.some((d) => d.id === "a-unsent"), "未发送草稿保留");
        const restored = drafts.find((d) => d.path === "/a.md");
        assert.ok(restored != null, "锚点附件草稿恢复");
        assert.equal(restored.originalText, "原文");
        assert.equal(restored.userAnnotation, "批一下");
        assert.notEqual(restored.id, "a-unsent", "恢复草稿新 mint id");

        assert.equal(sent.length, 1);
        assert.equal(sent[0]?.channel, IPC_CHANNELS.COMPOSER_ATTACHMENTS_SUGGEST);
        assert.deepEqual(sent[0]?.payload, {
            sessionId,
            attachments: [],
        });

        ComposerAttachmentsSuggestForwarder.setTarget(() => undefined);
    });

    it("T-UO4 rewind: rollback 后 main 侧 annotate store 清空、推空", async () => {
        const sessionId = await createSession("rewind");
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const userMsg = await rt.messages.append(
            sessionId,
            NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("问一下")).build()
        );
        const assistantAppend = await rt.messages.append(
            sessionId,
            NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("答一下")).build()
        );
        if (!assistantAppend.ok) throw assistantAppend.error;
        const assistant = assistantAppend.value;
        void userMsg;

        annotateDraftService.add(sessionId, {
            id: "a-unsent",
            path: "/keep.md",
            originalText: "foo",
            userAnnotation: "note",
        });
        assert.equal(annotateDraftService.list(sessionId).length, 1);

        const sent: Array<{ channel: string; payload: unknown }> = [];
        ComposerAttachmentsSuggestForwarder.setTarget(() => {
            return {
                send(channel: string, payload: unknown) {
                    sent.push({ channel, payload });
                },
            } as never;
        });

        const result = await Messages.rollback({
            projectId,
            sessionId,
            messageId: assistant.id,
            mode: "rewind",
            skipVfsReconcile: true,
        });
        assert.equal(result.ok, true);
        assert.equal(annotateDraftService.list(sessionId).length, 0);
        assert.equal(sent.length, 1);
        assert.deepEqual(sent[0]?.payload, {
            sessionId,
            attachments: [],
        });

        ComposerAttachmentsSuggestForwarder.setTarget(() => undefined);
    });
});
