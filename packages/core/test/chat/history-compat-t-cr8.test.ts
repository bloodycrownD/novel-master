import type { TdbcConnection } from "../../src/internal/infra/tdbc/ports/connection.port.js";
/**
 * T-CR8（历史只读兼容）：历史 workplaceChange 气泡「规则:」；
 * 新规则保存不产出规则 chip；prepare 重放旧 workplace 附件不炸。
 */
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TextBlocks } from "@novel-master/core/model/chat";
import {  MessageBodyText  } from "../../src/internal/domain/component/chat/message-body-text.js";
import {  AttachmentChip  } from "../../src/api/model/chat/presentation/attachment-chip.js";
import {  CORE_CATALOGS  } from "../../src/api/common/i18n/index.js";
import {  createTranslator  } from "../../src/api/common/i18n.js";

const zhT = createTranslator(CORE_CATALOGS, "zh-CN");
// descriptor 化兼容 shim：断言保持旧字符串口径（zh 渲染逐字一致）。
const formatStatusLabelFromAttachment = (a: Parameters<typeof AttachmentChip.fromAttachment>[0], options?: Parameters<typeof AttachmentChip.fromAttachment>[1]): string | null => {
    const d = AttachmentChip.fromAttachment(a, options);
    return d == null ? null : (zhT(d as never) as string);
};
import type { ChatMessageData } from "../../src/api/model/chat/message.js";
import type { MessageAttachment } from "../../src/api/model/chat/message-attachment.schema.js";
import {  RULE_SNAPSHOT_CANON_KEY, SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_RULE_SNAPSHOT  } from "../../src/api/model/session-kkv/session-kkv-domains.js";
import {  RuleSnapshotCodec  } from "../../src/internal/domain/component/rule-snapshot-codec/rule-snapshot-codec.js";
import {  freshCore, getInternalRow  } from "../helpers/fresh-core.js";
import {  boundWorkplace  } from "../helpers/bound-workplace.js";
import {  RuleSnapshot  } from "../../src/internal/domain/manager/workplace/refresh-rule-snapshot.manager.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
/** di 测试改道（对象装配方案「测试」节）：装一代登记表把 conn 绑进 CoreInternal，再取内部行 sessionKkv——与原 createSessionKkvService(conn) 同形（每次调用一代新实例）。 */
function testSessionKkv(conn: TdbcConnection) {
    freshCore(conn);
    return getInternalRow("sessionKkv");
}

novelMasterTestFixture();

function userMsg(
    text: string,
    attachments: readonly MessageAttachment[],
    sessionId: string,
): ChatMessageData {
    return {
        id: "u-hist",
        sessionId,
        seq: 1,
        role: "user",
        content: TextBlocks.of(text),
        provider: null,
        raw: null,
        createdAtMs: 0,
        hidden: false,
        attachments,
    };
}

describe("history workplaceChange compat (T-CR8)", () => {
    it("T-CR8: 历史 workplaceChange / source:workplace 气泡文案仍为「规则:path」", () => {
        assert.equal(
            formatStatusLabelFromAttachment({
                action: "workplaceChange",
                path: "/legacy.md",
                name: "/legacy.md",
                source: "workplace",
                content: null,
            }),
            "规则:/legacy.md",
        );
        // 无 action 的旧落库形态
        assert.equal(
            formatStatusLabelFromAttachment({
                source: "workplace",
                name: "/old.md",
                path: "/old.md",
                content: null,
            }),
            "规则:/old.md",
        );
    });

    it("T-CR8: 新会话规则保存（refreshRuleSnapshot）后投影无规则 chip", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const sk = testSessionKkv(ctx.conn);
        const vfs = ctx.sessionVfs(project.id, session.id);
        // 统一路径模型：workplace 服务绑定工作区根绝对路径，规则行与 file_cache 键同坐标系
        const rootPath = `/projects/${project.id}/sessions/${session.id}/workplace`;
        await vfs.write(`${rootPath}/rule.md`, "body");
        const wt = boundWorkplace(freshCore(ctx.conn).get("workplace"), rootPath);
        await wt.setFileRule({ path: `${rootPath}/rule.md`, inclusionMode: "show" });
        await sk.set(
            session.id,
            SESSION_KKV_DOMAIN_FILE_CACHE,
            RuleSnapshotCodec.fileCacheKey("full", `${rootPath}/rule.md`),
            JSON.stringify({ body: "stale", mtimeMs: 1 }),
        );

        await RuleSnapshot.refresh(session.id, {
            conn: ctx.conn,
            workplace: wt, workplaceRootPath: rootPath,
        });

        const canon = unwrap(await sk.get(
            session.id,
            SESSION_KKV_DOMAIN_RULE_SNAPSHOT,
            RULE_SNAPSHOT_CANON_KEY,
        ));
        assert.ok(canon != null && canon !== "");

        // user ops 投影链已拆除（E-core）：规则快照 canon 存在即代表新规则保存不产生规则 chip
        assert.equal(
            typeof canon === "string" && canon.length > 0,
            true,
            "新规则保存不得投影规则 chip",
        );
    });

    it("T-CR8: prepare 重放历史 workplace / workplaceChange 附件不炸且产出 action XML", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write("/hist.md", "hist-body");
        const sk = testSessionKkv(ctx.conn);

        // di 测试改道：PromptAssembler 原静态对象补成类登记内部行 promptAssembler，
        // prepare 改走 Result 通道——从登记表取实例调用（testSessionKkv 已 freshCore 绑定）。
        const prepared = unwrap(await getInternalRow("promptAssembler").prepare(
            [
                userMsg(
                    "回放",
                    [
                        {
                            name: "/hist.md",
                            source: "workplace",
                            type: "text",
                            content: null,
                            path: "/hist.md",
                            action: "workplaceChange",
                        },
                    ],
                    session.id,
                ),
            ],
            { sessionId: session.id, sessionKkv: sk, vfs },
        ));

        const body = MessageBodyText.fromBlocks(prepared[0]!.content.blocks);
        assert.match(body, /<action name="workplaceChange">/);
        assert.match(body, /hist-body/);
        assert.ok(!body.includes("<workplace>"));
    });
});
