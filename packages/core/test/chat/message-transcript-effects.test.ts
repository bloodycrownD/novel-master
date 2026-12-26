/**
 * MessageTranscriptEffectsService 单测。
 */

import {  unwrap, unwrapErr, rejectsErr  } from "../helpers/result-unwrap.js";
import {  AppErrorOps as PkgAppErrorOps  } from "@novel-master/core/common";
import assert from 'node:assert/strict';
import {  describe, it  } from 'node:test';
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import {  DefaultMessageTranscriptEffectsService  } from '../../src/api/service/message/impl/message-transcript-effects.service.js';
import { freshCore, getInternalRow, registerInternalRow } from "../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import type { SessionKkvPort } from '../../src/api/model/session-kkv/session-kkv.js';
import {  SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_USER_VFS_PENDING, USER_VFS_PENDING_QUEUE_KEY  } from '../../src/api/model/session-kkv/session-kkv-domains.js';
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

        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u')).build()));
        const assistant = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('assistant').content([{ type: 'text', text: 'a' }]).build()));

        const count = unwrap(await ctx.messages.updateHiddenRange(session.id, 1, 2, true));
        assert.equal(count, 2);

        const updated = unwrap(await ctx.messages.queryById(assistant.id));
        assert.equal(updated.hidden, true);
    });

    it('T-WEC2：updateHiddenRange(false) 更新 hidden（transcript 纯委托包装已删，直连 MessageService）', async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));

        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u')).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('assistant').content([{ type: 'text', text: 'a' }]).build()));
        unwrap(await ctx.messages.updateHiddenRange(session.id, 1, 2, true));

        unwrap(await ctx.messages.updateHiddenRange(session.id, 1, 2, false));

        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.ok(messages.every(m => !m.hidden));
    });

    it('truncateMessagesAfter 删除 tail，VFS 不变', async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const effects = freshCore(ctx.conn).get('messageTranscriptEffectsService');

        await svfs.write('/keep.md', 'stable');
        const m1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('1')).build()));
        const m2 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('assistant').content([{ type: 'text', text: '2' }]).build()));
        await svfs.write('/tail.md', 'tail');
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, m2.id));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('3')).build()));

        await effects.truncateMessagesAfter(session.id, m1.seq);

        const left = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(left.length, 1);
        assert.equal(left[0]!.id, m1.id);
        assert.equal(unwrap(await svfs.read('/keep.md')).content, 'stable');
        assert.equal(unwrap(await svfs.read('/tail.md')).content, 'tail');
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
        unwrap(await effects.setMessageFloorAtMessage(project.id, session.id, anchor.id));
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
    });

    it('T-SF4：setMessageFloorAtMessage 后 prefix hidden、suffix visible', async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const effects = freshCore(ctx.conn).get('messageTranscriptEffectsService');

        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u1')).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('assistant').content([{ type: 'text', text: 'a1' }]).build()));
        const m3 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u2')).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('assistant').content([{ type: 'text', text: 'a2' }]).build()));
        unwrap(await ctx.messages.updateHiddenRange(session.id, 3, 4, true));

        const result = unwrap(await effects.setMessageFloorAtMessage(
            project.id,
            session.id,
            m3.id,
        ));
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
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('assistant').content([{ type: 'text', text: 'a' }]).build()));

        unwrap(await effects.setMessageFloorAtMessage(project.id, session.id, anchor.id));
    });

    it('T-SF6：置位不 truncate，消息条数不变', async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const effects = freshCore(ctx.conn).get('messageTranscriptEffectsService');

        await svfs.write('/keep.md', 'stable');
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('1')).build()));
        const m2 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('assistant').content([{ type: 'text', text: '2' }]).build()));
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, m2.id));
        const m3 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('3')).build()));

        const before = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        unwrap(await effects.setMessageFloorAtMessage(project.id, session.id, m3.id));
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
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('assistant').content([{ type: 'text', text: 'a1' }]).build()));
        const m3 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u2')).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('assistant').content([{ type: 'text', text: 'a2' }]).build()));
        unwrap(await ctx.messages.updateHiddenRange(session.id, 3, 3, true));

        const result = unwrap(await effects.setMessageFloorAtMessage(
            project.id,
            session.id,
            m3.id,
        ));
        assert.ok(result.shownCount >= 1);

        const updated = unwrap(await ctx.messages.queryById(m3.id));
        assert.equal(updated.hidden, false);
    });

    // T-SC3（S-1 迁移）：setMessageFloorAtMessage 的 4 步塞进 CoordinatedWrite 后，
    // 中间步骤（clear-rule-snapshot）抛错时，前面已执行的 hide/show 必须被逆序回滚，
    // 恢复可见性计数一致（ref_count 一致）——不能留半隐藏状态。
    it('T-SC3：setMessageFloorAtMessage 中间失败 → hide/show 回滚、可见性一致', async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));

        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u1')).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('assistant').content([{ type: 'text', text: 'a1' }]).build()));
        const m3 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u2')).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('assistant').content([{ type: 'text', text: 'a2' }]).build()));
        // 先把后两条隐藏，模拟“旧 floor 在 m3 之前”的历史状态
        unwrap(await ctx.messages.updateHiddenRange(session.id, 3, 4, true));

        const before = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        const beforeVisibility = before.map(m => ({ id: m.id, hidden: m.hidden }));

        // 包一层 sessionKkv：clearDomain(FILE_CACHE) 抛错，模拟最后一步（清文件缓存）失败
        const inner = testSessionKkv(ctx.conn);
        const failingKkv: SessionKkvPort = {
            get: (s, d, k) => inner.get(s, d, k),
            getMany: (s, d, keys) => inner.getMany(s, d, keys),
            set: (s, d, k, v) => inner.set(s, d, k, v),
            delete: (s, d, k) => inner.delete(s, d, k),
            async clearDomain(s, domain) {
                if (domain === SESSION_KKV_DOMAIN_FILE_CACHE) {
                    throw new Error('clear-file-cache boom');
                }
                return inner.clearDomain(s, domain);
            },
        };
        // di 测试改道（拍板②）：服务依赖改类内取值属性（conn / messages / sessionKkv 经
        // CoreContainer 取），构造零参——把抛错假件登记进当代内部行 sessionKkv 供其取用。
        registerInternalRow("sessionKkv", failingKkv);
        const effects = new DefaultMessageTranscriptEffectsService();

        // error-matrix-final R1：CoordinatedWrite 未知异常转 INFRA_UNEXPECTED_ERROR（cause
        // 透传），补偿（逆序回滚）沿 Result 交回，不再 reject。
        const sc3 = unwrapErr(
            await effects.setMessageFloorAtMessage(project.id, session.id, m3.id),
        );
        assert.equal(sc3.key, "INFRA_UNEXPECTED_ERROR");
        assert.match((sc3.cause as Error).message, /clear-file-cache boom/);

        // 可见性回滚：与调用前完全一致（hide-prefix 的 showRange 补偿 + show-suffix 的 hideRange 补偿）
        const after = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.deepEqual(
            after.map(m => ({ id: m.id, hidden: m.hidden })),
            beforeVisibility,
            '中间步骤失败后 hide/show 必须逆序回滚，可见性计数与调用前一致',
        );
    });

    it('T-SF7：role=system 抛错', async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const effects = freshCore(ctx.conn).get('messageTranscriptEffectsService');

        const system = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('system').content(TextBlocks.fromText('sys')).build()));

        await rejectsErr(
            () => effects.setMessageFloorAtMessage(project.id, session.id, system.id),
            (err: unknown) => {
                assert.ok(err instanceof Error);
                assert.match(err.message, /set-floor anchor role must be user/);
                return true;
            },
        );
    });

    it('T-AC1-2：role=assistant 锚点抛错且 transcript 不变', async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const effects = freshCore(ctx.conn).get('messageTranscriptEffectsService');

        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('u')).build()));
        const assistant = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role('assistant').content([{ type: 'text', text: 'a' }]).build()));

        const before = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));

        await rejectsErr(
            () =>
                effects.setMessageFloorAtMessage(
                    project.id,
                    session.id,
                    assistant.id,
                ),
            (err: unknown) => {
                assert.ok(err instanceof Error);
                assert.match(err.message, /set-floor anchor role must be user/);
                return true;
            },
        );

        const after = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.deepEqual(
            after.map(m => ({ id: m.id, hidden: m.hidden })),
            before.map(m => ({ id: m.id, hidden: m.hidden })),
        );
    });

    // cr-chat-1：get 全局按 id 查，跨会话传入他会话的合法 user 消息 id 时，
    // 必须按旧实现的 404 口径拦下——不得拿他会话的 seq 对本会话错误范围执行
    // hide/show、清 KKV 两域或失效 token cache。
    it('cr-chat-1：跨会话锚点 id 抛 CHAT_NOT_FOUND，两会话消息与 KKV 域零变化', async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const sessionA = unwrap(await ctx.sessions.create(project.id));
        const sessionB = unwrap(await ctx.sessions.create(project.id));
        // 容器取件行是包（dist）血缘：错误经包侧 AppError 类抛出，本用例的身份判定
        // 用包侧 AppErrorOps（is 按 instanceof 判定，跨血缘恒 false）。
        const effects = freshCore(ctx.conn).get('messageTranscriptEffectsService');
        const sk = testSessionKkv(ctx.conn);

        // 会话 A：user + assistant 两条（若副作用发生，前缀会被错误 hide）。
        unwrap(await ctx.messages.append(sessionA.id, NovelMasterChatMessage.builder().role('user').content(TextBlocks.fromText('a1')).build()));
        unwrap(await ctx.messages.append(sessionA.id, NovelMasterChatMessage.builder().role('assistant').content([{ type: 'text', text: 'a2' }]).build()));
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

        await rejectsErr(
            () =>
                effects.setMessageFloorAtMessage(project.id, sessionA.id, anchorB.id),
            (err: unknown) => {
                assert.ok(PkgAppErrorOps.is(err, 'CHAT_NOT_FOUND'));
                assert.equal(err.details?.sessionId, sessionA.id);
                assert.equal(err.details?.messageId, anchorB.id);
                return true;
            },
        );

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
