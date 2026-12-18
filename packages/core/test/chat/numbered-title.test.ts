/**
 * NumberedTitle 自动起名零件单测（原 SessionDefaultTitle 起名单测扩成三种形态：
 * 新建会话「新会话N」、复制「原名_N」、fork「原名_分叉_N」）。
 */

import assert from 'node:assert/strict';
import {  describe, it  } from 'node:test';
import {  NumberedTitle  } from '../../src/internal/domain/component/chat/numbered-title-calculator.js';
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from '../helpers/novel-master-fixture.js';
import {  unwrap  } from '../helpers/result-unwrap.js';

novelMasterTestFixture();

describe('NumberedTitle.next', () => {
    it('新建会话形态（无连接符）：returns 新会话1 when no numbered titles exist', () => {
        assert.equal(NumberedTitle.next([], '新会话', '', ''), '新会话1');
        assert.equal(NumberedTitle.next(['新会话', null, ''], '新会话', '', ''), '新会话1');
    });

    it('新建会话形态（无连接符）：skips taken numbers', () => {
        assert.equal(NumberedTitle.next(['新会话1', '新会话3'], '新会话', '', ''), '新会话2');
        assert.equal(NumberedTitle.next(['新会话1', '新会话2'], '新会话', '', ''), '新会话3');
    });

    it('新建会话形态：复制出来的「新会话_1」不占新建会话的号', () => {
        assert.equal(NumberedTitle.next(['新会话_1', '新会话_分叉_1'], '新会话', '', ''), '新会话1');
    });

    it('复制形态：前缀_序号，取首个未占用号', () => {
        assert.equal(NumberedTitle.next([], '我的小说'), '我的小说_1');
        assert.equal(NumberedTitle.next(['我的小说', null, '我的小说_1', '我的小说_3'], '我的小说'), '我的小说_2');
    });

    it('复制形态：别的名字、带标记的同前缀名、其它前缀的序号都不占号', () => {
        assert.equal(NumberedTitle.next(['我的小说_分叉_1', '我的小说_1_1', '我的小说集_1', '别人的小说_1'], '我的小说'), '我的小说_1');
    });

    it('fork 形态：前缀_分叉_序号，与复制形态互不占号', () => {
        assert.equal(NumberedTitle.next([], '第一章', '分叉'), '第一章_分叉_1');
        assert.equal(NumberedTitle.next(['第一章_分叉_1', '第一章_1', '第一章_2'], '第一章', '分叉'), '第一章_分叉_2');
        assert.equal(NumberedTitle.next(['第一章_分叉_1', '第一章_1'], '第一章'), '第一章_2');
    });

    it('前缀里带正则特殊字符或本身以数字结尾时不误认', () => {
        assert.equal(NumberedTitle.next(['v2_1', 'v2_分叉_1', 'a.b_1', 'a.b_2'], 'a.b'), 'a.b_3');
        assert.equal(NumberedTitle.next(['v2_1'], 'v2'), 'v2_2');
        // 「v2_11」不是「v2_1」的副本（前缀后面要紧跟连接符）。
        assert.equal(NumberedTitle.next(['v2_11'], 'v2_1'), 'v2_1_1');
    });
});

describe('SessionManager.copy 副本名去重', () => {
    it('同一会话连续复制两次得到「原名_1」与「原名_2」', async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-CP-${testIsolationSuffix()}`));
        const source = unwrap(await ctx.sessions.create(project.id, {title: '草稿'}));
        assert.equal(unwrap(await ctx.sessions.copy(source.id)).title, '草稿_1');
        assert.equal(unwrap(await ctx.sessions.copy(source.id)).title, '草稿_2');
    });
});

describe('SessionService.create autoTitlePrefix（核心按传入前缀去重编号）', () => {
    it('autoTitlePrefix 按项目内现有命名去重编号；显式 title 原样；不传不自动起名', async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-AT-${testIsolationSuffix()}`));

        const first = unwrap(await ctx.sessions.create(project.id, {autoTitlePrefix: '新会话'}));
        assert.equal(first.title, '新会话1');
        const second = unwrap(await ctx.sessions.create(project.id, {autoTitlePrefix: '新会话'}));
        assert.equal(second.title, '新会话2');

        const other = unwrap(await ctx.sessions.create(project.id, {autoTitlePrefix: 'New session'}));
        assert.equal(other.title, 'New session1', '换前缀后按新前缀独立编号');

        const explicit = unwrap(await ctx.sessions.create(project.id, {title: '自定义名'}));
        assert.equal(explicit.title, '自定义名');

        const none = unwrap(await ctx.sessions.create(project.id));
        assert.equal(none.title, null);
    });
});
