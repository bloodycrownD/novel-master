/**
 * R20 回滚 + 批注草稿处理合并编排（RollbackWithDraftManager）——恢复规则断言
 * （service-rules spec §二 R20，mobile use-chat-tab-message-actions-rollback.test.ts
 * 的正向恢复断言随迁核心，断言语义逐字保留：起点 T-UD1 的「未发送草稿与附件
 * 草稿并存 / restored toMatchObject / id 不复用锚点附件 id / rewind 清空 /
 * 回滚失败草稿一律不动 / 伪 path 附件防御过滤」）。
 *
 * 恢复规则本体：undo-send 在回滚事务前快照锚点附件，成功后
 * `AttachmentXmlCodec.decodeAnnotateDrafts` 解析出批注草稿逐条 `store.add`
 * （id 由 decode 新生成）；rewind 成功后 `store.clear`。
 *
 * @module test/chat/rollback-with-draft
 */
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  RollbackWithDraftManager  } from "../../src/internal/domain/manager/message/rollback-with-draft.manager.js";
// di 测试改道（对象装配拍板②）：chatAnnotateDraftStore 模块级单例退役为登记表常驻
// 内部行，manager 的 messageCheckpointManager / messageRepository 依赖改行间取——桩经
// registerInternalRow 盖行（repositoryManager 行已退役，仓储各为独立行）。
import {  ensureCoreContainerBound, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";

// 纯单测不装代：把登记表实例补绑给 src 侧 CoreContainer 取件口（幂等），否则管理器取件抛未绑定。
ensureCoreContainerBound();
import {  MessageRepository  } from "../../src/internal/domain/repository/message/impl/message.repository.js";
import type { MessageCheckpointManager } from "../../src/internal/domain/manager/message/message-checkpoint.manager.js";
import {  AttachmentXmlCodec  } from "../../src/internal/domain/component/chat/attachment/attachment-xml-codec.js";
import {  Result  } from "../../src/api/common/errors/result.js";
import {  AppError  } from "../../src/api/common/errors/app-error.js";
import type { NovelMasterChatMessage } from "../../src/api/model/message/message.js";
import type { AnnotateDraft } from "../../src/api/model/chat/annotate-draft.schema.js";

const SESSION = "sess-rollback-draft";
const PROJECT = "proj-1";
const ANCHOR_ID = "anchor-msg-1";

/** 批注草稿 store（登记表常驻内部行，install 换代不清缓存）经行取件口消费。 */
const draftStore = () => getInternalRow("chatAnnotateDraftStore");

/** 锚点消息桩（undo-send 锚点：plain user 文本 + 结构化附件）。 */
function anchorMessage(attachments: NovelMasterChatMessage["attachments"]): NovelMasterChatMessage {
    return {
        id: ANCHOR_ID,
        sessionId: SESSION,
        seq: 7,
        provider: null,
        raw: null,
        createdAtMs: 0,
        hidden: false,
        role: "user",
        content: [{kind: "text", text: "请看批注"}],
        ...(attachments == null ? {} : {attachments}),
    } as unknown as NovelMasterChatMessage;
}

interface Harness {
    readonly manager: RollbackWithDraftManager;
    readonly rollback: (ok: boolean) => void;
    rollbackCalls: Array<{sessionId: string; projectId: string; messageId: string}>;
}

/** 装配桩依赖（回滚事务通道 + 锚点消息读口），rollbackCalls 记录调用契约。 */
function makeHarness(anchor: NovelMasterChatMessage | null): Harness {
    const state: {ok: boolean; calls: Array<{sessionId: string; projectId: string; messageId: string}>} = {ok: true, calls: []};
    // 现行行名：messageRollbackService → messageCheckpointManager（rollbackToMessage 现带
    // 第 4 个可选参数 options，桩只记三个契约参数）；repositoryManager 行已退役，
    // messageRepository 为独立行——锚点读口按行直登（queryById 为现行读口名，签名直传 id）。
    registerInternalRow("messageCheckpointManager", {
        rollbackToMessage: async (sessionId, projectId, messageId) => {
            state.calls.push({sessionId, projectId, messageId});
            return state.ok ? Result.ok(undefined) : Result.err(new AppError("SESSION_BUSY", {detail: "会话忙", id: SESSION}));
        },
    } as unknown as MessageCheckpointManager);
    registerInternalRow("messageRepository", {
        queryById: async () => Result.ok(anchor),
    } as unknown as MessageRepository);
    return {manager: new RollbackWithDraftManager(), rollback: (ok) => { state.ok = ok; }, rollbackCalls: state.calls};
}

describe("R20 回滚与批注草稿处理合并编排（RollbackWithDraftManager.rollbackWithDraft）", () => {
    it("undo_send 含 annotate：未发送草稿保留、附件草稿恢复并存；id 不复用锚点附件 id（起点 T-UD1 断言随迁）", async () => {
        draftStore().clear(SESSION);
        // 预置「未发送草稿」（撤销发送前的输入框批注，不随回滚消失）。
        const unsent: AnnotateDraft = {id: "unsent-keep", path: "/keep.md", originalText: "未发送原文", userAnnotation: "未发送说明"};
        draftStore().add(SESSION, unsent);
        // 锚点附件：事务内会被截断删除的批注附件（事务前快照恢复）。
        const annotateAtt = AttachmentXmlCodec.encodeAnnotateAttachment({
            id: "sent-ann",
            path: "/chapter/a.md",
            originalText: "选中原文",
            userAnnotation: "请改短",
        });
        const h = makeHarness(anchorMessage([annotateAtt]));

        const rolled = await h.manager.rollbackWithDraft({sessionId: SESSION, projectId: PROJECT, messageId: ANCHOR_ID, mode: "undo-send"});

        assert.ok(rolled.ok);
        assert.deepEqual(h.rollbackCalls, [{sessionId: SESSION, projectId: PROJECT, messageId: ANCHOR_ID}], "回滚事务按入参原样执行");
        const drafts = draftStore().list(SESSION);
        assert.equal(drafts.length, 2, "未发送草稿与恢复草稿并存");
        assert.ok(drafts.some((d) => d.id === "unsent-keep" && d.path === "/keep.md"), "未发送草稿保留");
        const restored = drafts.find((d) => d.path === "/chapter/a.md");
        assert.ok(restored != null, "锚点附件草稿恢复");
        assert.deepEqual(
            {path: restored.path, originalText: restored.originalText, userAnnotation: restored.userAnnotation},
            {path: "/chapter/a.md", originalText: "选中原文", userAnnotation: "请改短"},
        );
        assert.notEqual(restored.id, "sent-ann", "恢复草稿 id 由 decode 新生成，不复用锚点附件 id");
        draftStore().clear(SESSION);
    });

    it("undo_send 无 annotate 附件：store 不新增（起点 T-UD2 净结果）", async () => {
        draftStore().clear(SESSION);
        const h = makeHarness(anchorMessage([{name: "/a.md", source: "workplace", type: "text", content: "正文", path: "/a.md", action: "write"}]));

        const rolled = await h.manager.rollbackWithDraft({sessionId: SESSION, projectId: PROJECT, messageId: ANCHOR_ID, mode: "undo-send"});

        assert.ok(rolled.ok);
        assert.deepEqual(draftStore().list(SESSION), [], "无批注附件不新增草稿");
    });

    it("伪 path 附件（message 形态 path）被防御过滤：不进草稿存储", async () => {
        draftStore().clear(SESSION);
        const pseudoPathAtt = AttachmentXmlCodec.encodeAnnotateAttachment({
            id: "pseudo-ann",
            path: "hist__message__:42", // message 形态伪 path（isMessagePath 命中）→ decode 跳过
            originalText: "x",
            userAnnotation: "y",
        });
        const h = makeHarness(anchorMessage([pseudoPathAtt]));

        const rolled = await h.manager.rollbackWithDraft({sessionId: SESSION, projectId: PROJECT, messageId: ANCHOR_ID, mode: "undo-send"});

        assert.ok(rolled.ok);
        assert.deepEqual(draftStore().list(SESSION), [], "伪 path 附件不进草稿存储");
    });

    it("rewind：回滚成功后清空该会话草稿（锚点角色分支）", async () => {
        draftStore().clear(SESSION);
        draftStore().add(SESSION, {id: "d-1", path: "/a.md", originalText: "t", userAnnotation: "u"});
        const h = makeHarness(null); // rewind 不读锚点（事务前快照仅 undo-send）

        const rolled = await h.manager.rollbackWithDraft({sessionId: SESSION, projectId: PROJECT, messageId: "target-1", mode: "rewind"});

        assert.ok(rolled.ok);
        assert.deepEqual(draftStore().list(SESSION), [], "rewind 清空会话草稿");
    });

    it("回滚失败：错误原样返回，草稿一律不动（undo-send 也不恢复）", async () => {
        draftStore().clear(SESSION);
        draftStore().add(SESSION, {id: "unsent-keep", path: "/keep.md", originalText: "未发送原文", userAnnotation: "未发送说明"});
        const annotateAtt = AttachmentXmlCodec.encodeAnnotateAttachment({
            id: "sent-ann",
            path: "/chapter/a.md",
            originalText: "选中原文",
            userAnnotation: "请改短",
        });
        const h = makeHarness(anchorMessage([annotateAtt]));
        h.rollback(false);

        const rolled = await h.manager.rollbackWithDraft({sessionId: SESSION, projectId: PROJECT, messageId: ANCHOR_ID, mode: "undo-send"});

        assert.equal(rolled.ok, false);
        assert.deepEqual(
            draftStore().list(SESSION).map((d) => d.id),
            ["unsent-keep"],
            "回滚失败草稿不动：未发送草稿原样保留、附件草稿不恢复",
        );
        draftStore().clear(SESSION);
    });
});
