/**
 * SessionDefaultTitle 起名零件单测（spec §二 R17：规则自 mobile 收进核心，
 * 断言逐字取基线 apps/mobile/__tests__/session-default-title.test.ts）。
 */

import assert from 'node:assert/strict';
import {  describe, it  } from 'node:test';
import {  SessionDefaultTitle  } from '../../src/internal/domain/component/chat/session-default-title.js';
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from '../helpers/novel-master-fixture.js';
import {  unwrap  } from '../helpers/result-unwrap.js';

novelMasterTestFixture();

describe('nextDefaultSessionTitle', () => {
    it('returns 新会话1 when no numbered titles exist', () => {
        assert.equal(SessionDefaultTitle.next([]), '新会话1');
        assert.equal(SessionDefaultTitle.next(['新会话', null, '']), '新会话1');
    });

    it('skips taken numbers', () => {
        assert.equal(SessionDefaultTitle.next(['新会话1', '新会话3']), '新会话2');
        assert.equal(SessionDefaultTitle.next(['新会话1', '新会话2']), '新会话3');
    });
});

describe('SessionService.create autoTitle（R17 接线：核心起名去重编号）', () => {
    it('autoTitle 置 true 按项目内现有命名去重编号；显式 title 原样；不传不自动起名', async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-AT-${testIsolationSuffix()}`));

        const first = unwrap(await ctx.sessions.create(project.id, {autoTitle: true}));
        assert.equal(first.title, '新会话1');
        const second = unwrap(await ctx.sessions.create(project.id, {autoTitle: true}));
        assert.equal(second.title, '新会话2');

        const explicit = unwrap(await ctx.sessions.create(project.id, {title: '自定义名'}));
        assert.equal(explicit.title, '自定义名');

        const none = unwrap(await ctx.sessions.create(project.id));
        assert.equal(none.title, null);
    });
});
