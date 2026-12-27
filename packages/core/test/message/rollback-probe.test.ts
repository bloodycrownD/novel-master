/**
 * T-R0（rollback-large-jank Step 1）：回滚链分段打点存在性断言。
 *
 * core 侧探针（RollbackProbe）经 MessageCheckpointFactory.createRollback options 注入——
 * 这里以收集数组为探针跑一次 rewind 回滚，断言 plan 拉取（行数/字节量）与
 * 事务各子步的打点都可被探针捕获；未注入时行为零变化（既有用例回归兜底）。
 * mobile 侧 [nm-rollback] 轴的 __DEV__ 门控断言在 apps/mobile 的
 * rollback-probe-timing.test.ts。
 */
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import {  freshCore  } from "../helpers/fresh-core.js";
import type { MessageRollbackServiceOptions, RollbackProbe } from "../../src/internal/domain/manager/message/message-checkpoint.manager.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/** 收集 (label, detail) 的探针，返回标签数组视图。 */
function collectProbe(): {
    options: MessageRollbackServiceOptions;
    labels: () => string[];
    details: () => Array<Record<string, number | string> | undefined>;
} {
    const labelList: string[] = [];
    const detailList: Array<Record<string, number | string> | undefined> = [];
    const probe: RollbackProbe = (label, detail) => {
        labelList.push(label);
        detailList.push(detail);
    };
    return {
        options: { probe },
        labels: () => labelList.slice(),
        details: () => detailList.slice(),
    };
}

describe("rollback chain probe (T-R0)", () => {
    it("T-R0: rewind 回滚全链探针可捕获 plan 拉取与事务各子步打点", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(
            `P-tr0-${testIsolationSuffix()}`,
        ));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);

        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("hi")).build()));
        const assistant1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "bye" }]).build()));
        await svfs.write("/tr0.md", "v1");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("tail")).build()));

        const collector = collectProbe();
        const core = freshCore(ctx.conn);
        core.register("sessionFsOptions", collector.options);
        const rollback = core.get("messageCheckpointManager");
        await rollback.rollbackToMessage(session.id, project.id, assistant1.id);

        const labels = collector.labels();
        // 链路骨架：入口 → plan 拉取 → 事务子步 → 提交 → 完成。
        // 文件面乐观锁观测点自变更点 23 起为 max-version-check（会话子树
        // MAX(version) 快照），旧 count-check（live 行数计数）已退役。
        for (const expected of [
            "rollback.begin",
            "rollback.plan.messages",
            "rollback.tx.begin",
            "rollback.tx.max-version-check",
            "rollback.tx.reconcile-done",
            "rollback.tx.truncate-done",
            "rollback.tx.commit",
            "rollback.done",
        ]) {
            assert.ok(
                labels.includes(expected),
                `探针应捕获 ${expected}，实际收到：${labels.join(", ")}`,
            );
        }

        // plan 拉取打点携带行数与源 content 字节量（spec Step 1 度量口径）；
        // Step 2 收窄后 rows 只计触发消息（clicked = assistant1，seq 含）起的
        // 消息——本用例即 assistant1 + tail 两条，fromSeq 同时记录下界。
        const planDetail = collector.details()[labels.indexOf("rollback.plan.messages")];
        assert.equal(planDetail?.rows, 2);
        assert.equal(planDetail?.fromSeq, assistant1.seq);
        assert.equal(
            typeof planDetail?.contentBytes,
            "number",
        );
        assert.ok((planDetail?.contentBytes as number) > 0);

        // 回滚语义不受探针影响（rewind 保留锚点，tail 截断）。
        const left = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(left.length, 2);
    });

    it("未注入探针（默认）时回滚行为零变化", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(
            `P-tr0b-${testIsolationSuffix()}`,
        ));
        const session = unwrap(await ctx.sessions.create(project.id));

        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("a")).build()));
        const assistant1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "b" }]).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("c")).build()));

        // 不传 options（desktop/cli 形态）——不应抛错、行为与既有一致。
        const rollback = freshCore(ctx.conn).get("messageCheckpointManager");
        await rollback.rollbackToMessage(session.id, project.id, assistant1.id, {
            skipVfsReconcile: true,
        });
        const left = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(left.length, 2);
    });
});
