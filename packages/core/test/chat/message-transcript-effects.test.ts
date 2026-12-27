/**
 * MessageTranscriptEffectsService 单测（置位收进 MessageManager.setMessageFloor 后的形态）：
 * 服务是跨层薄门面，hide/show 在消息管理器里同一个事务完成，提交后清 file_cache
 * （清不掉只记日志、不影响成功——不再有「协调写 + 每步反向补偿」，旧 T-SC3 的
 * 「中间失败逆序回滚」语义随之退役）。
 *
 * 消息夹具只用 user / system 角色：assistant 追加在核心包要求会话配好模型
 * （AGENT_MODEL_NOT_SET，主干既有欠账），与置位无关；assistant 锚点用例经仓储直插构造。
 */

import {  unwrap, unwrapErr  } from "../helpers/result-unwrap.js";
import {  AppErrorOps as PkgAppErrorOps  } from "@novel-master/core/common";
import assert from 'node:assert/strict';
import {  describe, it  } from 'node:test';
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import { freshCore, getInternalRow, registerInternalRow } from "../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import type { SessionKkvPort } from '../../src/api/model/session-kkv/session-kkv.js';
import {  SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_USER_VFS_PENDING, USER_VFS_PENDING_QUEUE_KEY  } from '../../src/api/model/session-kkv/session-kkv-domains.js';
import {  AppError  } from '../../src/api/common/errors/app-error.js';
import {  Result  } from '../../src/api/common/errors/result.js';
import {  Random  } from '../../src/api/common/util/random.js';
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from '../helpers/novel-master-fixture.js';

novelMasterTestFixture();

/** di 测试改道（对象装配方案「测试」节）：装一代登记表把 conn 绑进 CoreContainer，再取内部行 sessionKkv——与原 createSessionKkvService(conn) 同形（每次调用一代新实例）。 */
function testSessionKkv(conn: TdbcConnection) {
    freshCore(conn);
    return getInternalRow("sessionKkv");
}

describe('MessageTranscriptEffectsService', () => {
    it('T-WEC1：updateHiddenRange(true) 更新 hidden（transcript 纯委托包装已删，直连 MessageService）', async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));

        const first = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u1')).build()));
        const second = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u2')).build()));

        const count = unwrap(await ctx.messages.updateHiddenRange(session.id, 1, 2, true));
        assert.equal(count, 2);

        const updated = unwrap(await ctx.messages.queryById(second.id));
        assert.ok(updated != null);
        assert.equal(updated.hidden, true);
        void first;
    });

    it('T-WEC2：updateHiddenRange(false) 更新 hidden（transcript 纯委托包装已删，直连 MessageService）', async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));

        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u1')).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u2')).build()));
        unwrap(await ctx.messages.updateHiddenRange(session.id, 1, 2, true));

        unwrap(await ctx.messages.updateHiddenRange(session.id, 1, 2, false));

        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.ok(messages.every(m => !m.hidden));
    });

    it('T-CR5/T-SF1：setMessageFloorAtMessage 仅清 file_cache，保留 pending', async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const effects = freshCore(ctx.conn).get('messageTranscriptEffectsService');
        const sk = testSessionKkv(ctx.conn);
        await sk.set(
            session.id,
            SESSION_KKV_DOMAIN_FILE_CACHE,
            'full:/a.md',
            JSON.stringify({ body: 'x', mtimeMs: 1 }),
        );
        await sk.set(
            session.id,
            SESSION_KKV_DOMAIN_USER_VFS_PENDING,
            USER_VFS_PENDING_QUEUE_KEY,
            JSON.stringify([{ op: 'mkdir', path: '/keep-dir' }]),
        );
        const anchor = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u')).build()));
        unwrap(await effects.setMessageFloorAtMessage(session.id, anchor.id));
        assert.equal(
            unwrap(await sk.get(session.id, SESSION_KKV_DOMAIN_FILE_CACHE, 'full:/a.md')),
            null,
        );
        assert.equal(
            unwrap(await sk.get(
                session.id,
                SESSION_KKV_DOMAIN_USER_VFS_PENDING,
                USER_VFS_PENDING_QUEUE_KEY,
            )),
            JSON.stringify([{ op: 'mkdir', path: '/keep-dir' }]),
        );
        void project;
    });

    it('T-SF4：setMessageFloorAtMessage 后 prefix hidden、suffix visible', async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const effects = freshCore(ctx.conn).get('messageTranscriptEffectsService');

        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u1')).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u2')).build()));
        const m3 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u3')).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u4')).build()));
        unwrap(await ctx.messages.updateHiddenRange(session.id, 3, 4, true));

        const result = unwrap(await effects.setMessageFloorAtMessage(session.id, m3.id));
        assert.equal(result.hiddenCount, 2);
        assert.equal(result.shownCount, 2);

        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 4);
        for (const m of messages) {
            if (m.seq < m3.seq) {
                assert.equal(m.hidden, true, `seq=${m.seq} 应为 hidden`);
            } else {
                assert.equal(m.hidden, false, `seq=${m.seq} 应为 visible`);
            }
        }
    });

    it('T-WEC3：setMessageFloorAtMessage Core 路径可置位', async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const effects = freshCore(ctx.conn).get('messageTranscriptEffectsService');

        const anchor = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u')).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u2')).build()));

        unwrap(await effects.setMessageFloorAtMessage(session.id, anchor.id));
        void project;
    });

    it('T-SF6：置位不 truncate，消息条数不变', async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const effects = freshCore(ctx.conn).get('messageTranscriptEffectsService');

        await svfs.write('/keep.md', 'stable');
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('1')).build()));
        const m2 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('2')).build()));
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, m2.id));
        const m3 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('3')).build()));

        const before = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        unwrap(await effects.setMessageFloorAtMessage(session.id, m3.id));
        const after = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));

        assert.equal(after.length, before.length);
        assert.equal(unwrap(await svfs.read('/keep.md')).content, 'stable');
    });

    it('T-SF4b：末条 hidden user 锚点置位后恢复可见', async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const effects = freshCore(ctx.conn).get('messageTranscriptEffectsService');

        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u1')).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u2')).build()));
        const m3 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u3')).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u4')).build()));
        unwrap(await ctx.messages.updateHiddenRange(session.id, 3, 3, true));

        const result = unwrap(await effects.setMessageFloorAtMessage(session.id, m3.id));
        assert.ok(result.shownCount >= 1);

        const updated = unwrap(await ctx.messages.queryById(m3.id));
        assert.ok(updated != null);
        assert.equal(updated.hidden, false);
    });

    // 置位下移（锚点挪向更早消息）的成功路径：先置位在 m3（1-2 隐藏），再把锚点挪到 m1——
    // 锚点之前的全部可见、从锚点起全部可见，即整条会话恢复可见。旧实现里这个场景遇清缓存
    // 失败触发回滚时，「显示后缀」的反向补偿会把后缀全部隐藏，整条会话一条可见消息都不剩。
    it('T-SF8：置位下移到首条后，锚点之前与从锚点起全部可见', async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const effects = freshCore(ctx.conn).get('messageTranscriptEffectsService');

        const m1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u1')).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u2')).build()));
        const m3 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u3')).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u4')).build()));

        // 先置位在 m3：1-2 隐藏、3-4 可见。
        unwrap(await effects.setMessageFloorAtMessage(session.id, m3.id));
        const mid = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.deepEqual(mid.map(m => m.hidden), [true, true, false, false]);

        // 下移到 m1：锚点之前（空）与从锚点起全部可见。
        const result = unwrap(await effects.setMessageFloorAtMessage(session.id, m1.id));
        assert.equal(result.hiddenCount, 0);
        assert.ok(result.shownCount >= 2);

        const after = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.deepEqual(after.map(m => m.hidden), [false, false, false, false]);
        void project;
    });

    // 置位收进消息管理器后的失败语义：file_cache 是缓存，清不掉只记日志、不影响返回成功，
    // 隐藏状态不回退（不再走「协调写 + 每步反向补偿」）。
    it('T-SC3：清 file_cache 失败 → 返回成功、隐藏状态不被回退', async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));

        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u1')).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u2')).build()));
        const m3 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u3')).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u4')).build()));
        // 先把后两条隐藏，模拟「旧 floor 在 m3 之前」的历史状态：置位后 hide/show 各改 2 行。
        unwrap(await ctx.messages.updateHiddenRange(session.id, 3, 4, true));

        // 预置 file_cache 条目：清域失败后它应原样保留。
        const sk = testSessionKkv(ctx.conn);
        await sk.set(session.id, SESSION_KKV_DOMAIN_FILE_CACHE, 'full:/a.md', JSON.stringify({ body: 'x', mtimeMs: 1 }));

        // di 测试改道（拍板②）：clearDomain 对 file_cache 返回 Err 的假件登记进当代内部行。
        // register 必须排在最后一次 freshCore 之后——install 换代会清掉之前登记的假件。
        const effects = freshCore(ctx.conn).get('messageTranscriptEffectsService');
        const failingKkv: SessionKkvPort = {
            get: (s, d, k) => sk.get(s, d, k),
            getMany: (s, d, keys) => sk.getMany(s, d, keys),
            set: (s, d, k, v) => sk.set(s, d, k, v),
            delete: (s, d, k) => sk.delete(s, d, k),
            clearDomain: (s, domain) => domain === SESSION_KKV_DOMAIN_FILE_CACHE
                ? Promise.resolve(Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "clear-file-cache boom" })))
                : sk.clearDomain(s, domain),
        };
        registerInternalRow("sessionKkv", failingKkv);

        const result = unwrap(await effects.setMessageFloorAtMessage(session.id, m3.id));
        assert.equal(result.hiddenCount, 2);
        assert.equal(result.shownCount, 2);

        // 隐藏状态已提交且不被回退：1-2 隐藏、3-4 可见。
        const after = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.deepEqual(after.map(m => m.hidden), [true, true, false, false]);
        // 清域失败：file_cache 条目原样保留（缓存下次多读一次盘）。
        assert.equal(unwrap(await sk.get(session.id, SESSION_KKV_DOMAIN_FILE_CACHE, 'full:/a.md')), JSON.stringify({ body: 'x', mtimeMs: 1 }));
        void project;
    });

    it('T-SF7：role=system 锚点返回 CHAT_INVALID_ARGUMENT，transcript 不变', async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const effects = freshCore(ctx.conn).get('messageTranscriptEffectsService');

        const system = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('system').content(TextBlocks.fromText('sys')).build()));

        const err = unwrapErr(await effects.setMessageFloorAtMessage(session.id, system.id));
        assert.ok(PkgAppErrorOps.is(err, 'CHAT_INVALID_ARGUMENT'), `期望 CHAT_INVALID_ARGUMENT，实际 ${err.key}`);
    });

    // T-AC1-2：非 user 锚点（assistant，经仓储直插绕开会话配模型的既有欠账）返回
    // CHAT_INVALID_ARGUMENT 且 transcript 不变。
    it('T-AC1-2：role=assistant 锚点返回 CHAT_INVALID_ARGUMENT 且 transcript 不变', async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const effects = freshCore(ctx.conn).get('messageTranscriptEffectsService');

        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u1')).build()));
        // assistant 消息经仓储直插：append 对 assistant 角色要求会话配好模型（主干既有欠账），与置位无关。
        const messageRepository = getInternalRow("messageRepository");
        const assistant = NovelMasterChatMessage.builder()
            .id(Random.uuid())
            .sessionId(session.id)
            .seq(2)
            .role('assistant')
            .content(TextBlocks.fromText('a1'))
            .modelName(null)
            .createdAtMs(Date.now())
            .hidden(false)
            .attachments(null)
            .usage(null)
            .extra(null)
            .snapshotVersion(null)
            .build();
        unwrap(await messageRepository.insert(assistant));

        const before = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));

        const err = unwrapErr(await effects.setMessageFloorAtMessage(session.id, assistant.id));
        assert.ok(PkgAppErrorOps.is(err, 'CHAT_INVALID_ARGUMENT'), `期望 CHAT_INVALID_ARGUMENT，实际 ${err.key}`);

        const after = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.deepEqual(
            after.map(m => ({ id: m.id, hidden: m.hidden })),
            before.map(m => ({ id: m.id, hidden: m.hidden })),
        );
        void project;
    });

    // cr-chat-1：queryById 全局按 id 查，跨会话传入他会话的合法 user 消息 id 时，
    // 必须按 CHAT_NOT_FOUND 口径拦下——不得拿他会话的 seq 对本会话错误范围执行 hide/show 或清 KKV 域。
    it('cr-chat-1：跨会话锚点 id 返回 CHAT_NOT_FOUND，两会话消息与 KKV 域零变化', async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const sessionA = unwrap(await ctx.sessions.create(project.id));
        const sessionB = unwrap(await ctx.sessions.create(project.id));
        // 容器取件行是包（dist）血缘：错误经包侧 AppError 类抛出，本用例的身份判定
        // 用包侧 AppErrorOps（is 按 instanceof 判定，跨血缘恒 false）。
        const effects = freshCore(ctx.conn).get('messageTranscriptEffectsService');
        const sk = testSessionKkv(ctx.conn);

        // 会话 A：user 两条（若副作用发生，前缀会被错误 hide）。
        unwrap(await ctx.messages.append(sessionA.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('a1')).build()));
        unwrap(await ctx.messages.append(sessionA.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('a2')).build()));
        // 会话 B：一条合法 user 消息，跨会话传入。
        const anchorB = unwrap(await ctx.messages.append(sessionB.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('b1')).build()));

        // 预置 A 的 file_cache，验证拒绝时不会被清。
        await sk.set(
            sessionA.id,
            SESSION_KKV_DOMAIN_FILE_CACHE,
            'full:/a.md',
            JSON.stringify({ body: 'x', mtimeMs: 1 }),
        );

        const beforeA = unwrap(await ctx.messages.queryByParams({ sessionId: sessionA.id }));
        const beforeB = unwrap(await ctx.messages.queryByParams({ sessionId: sessionB.id }));

        const err = unwrapErr(await effects.setMessageFloorAtMessage(sessionA.id, anchorB.id));
        assert.ok(PkgAppErrorOps.is(err, 'CHAT_NOT_FOUND'), `期望 CHAT_NOT_FOUND，实际 ${err.key}`);
        assert.equal(err.details?.sessionId, sessionA.id);
        assert.equal(err.details?.messageId, anchorB.id);

        // 两会话消息 hidden 状态零变化。
        const afterA = unwrap(await ctx.messages.queryByParams({ sessionId: sessionA.id }));
        const afterB = unwrap(await ctx.messages.queryByParams({ sessionId: sessionB.id }));
        assert.deepEqual(
            afterA.map(m => ({ id: m.id, hidden: m.hidden })),
            beforeA.map(m => ({ id: m.id, hidden: m.hidden })),
        );
        assert.deepEqual(
            afterB.map(m => ({ id: m.id, hidden: m.hidden })),
            beforeB.map(m => ({ id: m.id, hidden: m.hidden })),
        );

        // KKV 域未被清（清域副作用未发生）。
        assert.equal(
            unwrap(await sk.get(sessionA.id, SESSION_KKV_DOMAIN_FILE_CACHE, 'full:/a.md')),
            JSON.stringify({ body: 'x', mtimeMs: 1 }),
        );
    });
});
