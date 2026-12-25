import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
/**
 * T-CR8（历史只读兼容）：历史 workplaceChange 气泡「规则:」；
 * prepare 重放旧 workplace 附件不炸。（原「新会话规则保存后投影无规则 chip」一条随规则快照退役删除。）
 */
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TextBlocks } from "@novel-master/core/model/message";
import {  MessageBodyText  } from "../../src/internal/domain/component/message/message-body-text-formatter.js";
import {  AttachmentChip  } from "../../src/api/model/chat/presentation/attachment-chip.js";
import {  CORE_CATALOGS  } from "../../src/api/common/i18n/index.js";
import {  createTranslator  } from "../../src/api/common/i18n/translator.js";

const zhT = createTranslator(CORE_CATALOGS, "zh-CN");
// descriptor 化兼容 shim：断言保持旧字符串口径（zh 渲染逐字一致）。
const formatStatusLabelFromAttachment = (a: Parameters<typeof AttachmentChip.fromAttachment>[0], options?: Parameters<typeof AttachmentChip.fromAttachment>[1]): string | null => {
    const d = AttachmentChip.fromAttachment(a, options);
    return d == null ? null : (zhT(d as never) as string);
};
import type { NovelMasterChatMessage } from "../../src/api/model/message/message.js";
import type { MessageAttachment } from "../../src/api/model/message/message-attachment.schema.js";
import {  freshCore, getInternalRow  } from "../helpers/fresh-core.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
/** di 测试改道（对象装配方案「测试」节）：装一代登记表把 conn 绑进 CoreContainer，再取内部行 sessionKkv——与原 createSessionKkvService(conn) 同形（每次调用一代新实例）。 */
function testSessionKkv(conn: TdbcConnection) {
    freshCore(conn);
    return getInternalRow("sessionKkv");
}

novelMasterTestFixture();

function userMsg(
    text: string,
    attachments: readonly MessageAttachment[],
    sessionId: string,
): NovelMasterChatMessage {
    return {
        id: "u-hist",
        sessionId,
        seq: 1,
        role: "user",
        content: new TextBlocks(text),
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
