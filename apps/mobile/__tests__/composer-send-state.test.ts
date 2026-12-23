/**
 * Composer 发送态推导（`deriveComposerSendState` / `findLastVisibleMessage`）。
 *
 * ## 为什么有这个文件
 *
 * 这层推导原先没有独立测试面，只被 `chat-composer.integration.test.tsx` 顺带
 * 覆盖（挂真 `ChatComposer`，断发送键 disabled / onPress 是否起 run）。Step 8
 * legacy 转录引擎退役、`ChatComposer.tsx` 删除后那个文件整体退场，这层推导就
 * 成了「Provider 每次渲染都在算、却没有测试」的东西——所以按纯函数域补一份。
 *
 * 分工（其余判定面各有其主，不要在这里重复）：
 * - `isPlainUserText` 的 block 级细账 → `packages/core/test/chat/chat-message-undo-send.test.ts`
 *   （T-B3-01/05/06，含 tool_result 守卫）。
 * - 「有没有可发输入」的三元门闩（正文 / attach / 批注）→ `packages/core/test/chat/composer-send-intent.test.ts`
 *   （T-CR3 / T-CR4 / T-UO3 镜像）。
 * - send 三分支的**路由**（needModel / 空续跑 / 正常发送）→ `use-chat-composer-controller.test.tsx`。
 * - 同一 run 的二次受理被拒、finishRun 的 refcount 兑底 → `SessionStreamUnitManager` 自己的测试面。
 *
 * 本文件只锁 RN 侧这一层薄推导：**取末条可见消息** + **role 决定可否空续跑**。
 */
import {describe, expect, it} from '@jest/globals';
import { type ChatMessageData } from '@novel-master/core/model/message';
import {ComposerSendState} from '@/lib/logic/chat/composer-send-state'

// derive 经 chat 服务行取 isPlainUserText（spec §3.3 改道）：测试槽按真实形态给
// 核心零件单例（成员逐字同参），jest.mock 把 Container.get 接到 fakeGet。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
import {fakeServices, resetFakeServices} from '../test-utils/fake-services';
import {CoreServices} from '@novel-master/core/registry';
import {Container} from '@/lib/container';
import {beforeEach} from '@jest/globals';

beforeEach(() => {
    resetFakeServices();
    // 对象装配改道（原核心包出口单例 ChatParts 随「两端不引核心包实例」退役）：槽给
    // 核心登记表 chatParts 常驻行实例（成员逐字同参）。
    fakeServices('chat', CoreServices.get('chatPartsService'));
});

/** 与生产 ChatTabProvider 同参形态：isPlainUserText 经 chat 服务行直传（T-U1 注入面）。 */
const derive = (lastMessage: ChatMessageData | undefined) => ComposerSendState.derive(lastMessage, Container.get('chat').isPlainUserText);

function message(
    id: string,
    role: 'user' | 'assistant',
    blocks: ChatMessageData['content']['blocks'] = [
        {type: 'text', text: 'hi'},
    ],
    hidden = false,
): ChatMessageData {
    return {
        id,
        sessionId: 's1',
        seq: 1,
        role,
        content: {blocks},
        provider: null,
        raw: null,
        createdAtMs: 1,
        hidden,
    };
}

describe('composer-send-state 薄推导', () => {
    it('无消息：不可空续跑、末条非纯文本（发送键全灰）', () => {
        expect(ComposerSendState.findLastVisibleMessage([])).toBeUndefined();
        expect(derive(undefined)).toEqual({
            canResumeWithoutInput: false,
            lastMessageIsPlainUserText: false,
        });
    });

    it('findLastVisibleMessage 跳过尾部隐藏消息（隐藏不改可见性语义）', () => {
        const visible = message('m1', 'user');
        const hiddenTail = message('m2', 'assistant', undefined, true);
        expect(ComposerSendState.findLastVisibleMessage([visible, hiddenTail])).toBe(visible);
    });

    it('末条为 user 纯文本：可空续跑 + 锁「带字发送」', () => {
        const last = message('m1', 'user', [{type: 'text', text: '看这里'}]);
        expect(derive(last)).toEqual({
            canResumeWithoutInput: true,
            lastMessageIsPlainUserText: true,
        });
    });

    it('T-PM5：末条为含 tool_result 的 user 消息——可空续跑但解锁带字发送', () => {
        // 这是 T-PM5 的核心：tool_result 的 user 轮**不该**被当「纯文本轮」锁死，
        // 用户能接着打字；isPlainUserText 的 tool_result 守卫见 core T-B3-06。
        const last = message('m1', 'user', [
            {type: 'tool_result', toolUseId: 't1', tool: 'read', result: {ok: true, value: 'done'}},
        ]);
        expect(derive(last)).toEqual({
            canResumeWithoutInput: true,
            lastMessageIsPlainUserText: false,
        });
    });

    it('末条为 assistant：不可空续跑（等回复中），末条非纯文本', () => {
        const last = message('m1', 'assistant');
        expect(derive(last)).toEqual({
            canResumeWithoutInput: false,
            lastMessageIsPlainUserText: false,
        });
    });
});
