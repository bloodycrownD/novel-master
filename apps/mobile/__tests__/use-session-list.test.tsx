/**
 * T-M7（Step 11）：useSessionList 的刷新时机——活跃集合成员增减各重拉一次、
 * 同集合连续通知不重拉、聚焦重拉、会话清单事件通知重拉；含 GWT-7 回归
 * （判活只看活跃集合，run 收尾即隐、不挂 isCurrent）与中断集合的逐事件更新。
 */
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type { Session } from '@novel-master/core/model/session';
import {SimpleEventBus} from '@novel-master/core/common';
import {EVENT_SESSION_CREATE} from '@novel-master/core/model/events';
import {Container} from '@/lib/container';
import {useSessionList, type SessionListState} from '@/lib/hooks/chat/useSessionList';
import type {SessionService} from '@/api/session/session.service';

// useSessionList 第 87 行经 eventService 订阅会话清单变化；eventService 行惰性
// new EventService()，构造即取 eventBus。EventService 行被 LazyRegistry 缓存，
// 故用同一个模块级 bus 登记，跨测试不串。
const sharedEventBus = new SimpleEventBus();

const mockFocusCallbacks: Array<() => void> = [];

jest.mock('@react-navigation/native', () => {
    const mockReact = require('react');
    return {
        useFocusEffect: (cb: () => void | (() => void)) => {
            mockReact.useEffect(() => {
                mockFocusCallbacks.push(cb);
                const cleanup = cb();
                return typeof cleanup === 'function' ? cleanup : undefined;
            }, [cb]);
        },
    };
});

const mounted: TestRenderer.ReactTestRenderer[] = [];

afterEach(async () => {
    await act(async () => {
        for (const renderer of mounted.splice(0)) {
            renderer.unmount();
        }
    });
});

beforeEach(() => {
    mockFocusCallbacks.length = 0;
    Container.register('eventBus', sharedEventBus as never);
});

const sessions: Session[] = [
    {id: 's1', projectId: 'p1', title: '会话一', parentSessionId: null, createdAtMs: 1, updatedAtMs: 2, deletedAtMs: null, agentConfig: null, copyStatus: null, copySourceSessionId: null, copySourceSeq: null},
    {id: 's2', projectId: 'p1', title: '会话二', parentSessionId: null, createdAtMs: 3, updatedAtMs: 4, deletedAtMs: null, agentConfig: null, copyStatus: null, copySourceSessionId: null, copySourceSeq: null},
];

function makeFakeService() {
    const listeners = new Set<() => void>();
    const changeListeners = new Set<() => void>();
    let active = new Set<string>();
    let interrupted = new Set<string>();
    const list = jest.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({ok: true as const, value: sessions}));
    const service = {
        queryByParams: list,
        create: async () => ({ok: true as const, value: sessions[0]!}),
        rename: async () => ({ok: true as const, value: sessions[0]!}),
        delete: async () => ({ok: true as const, value: undefined}),
        copy: async () => ({ok: true as const, value: sessions[0]!}),
        stop: () => ({ok: true as const, value: undefined}),
        activity: () => ({
            activeIds: new Set(active),
            interruptedIds: new Set(interrupted),
            subscribe: (listener: () => void) => {
                listeners.add(listener);
                return () => {
                    listeners.delete(listener);
                };
            },
        }),
        subscribeChanges: (listener: () => void) => {
            changeListeners.add(listener);
            return () => {
                changeListeners.delete(listener);
            };
        },
    } as unknown as SessionService;
    return {
        service,
        list,
        setActive(ids: string[]) {
            active = new Set(ids);
        },
        setInterrupted(ids: string[]) {
            interrupted = new Set(ids);
        },
        notify() {
            for (const listener of [...listeners]) {
                listener();
            }
        },
        notifyChanges() {
            for (const listener of [...changeListeners]) {
                listener();
            }
        },
    };
}

function mountList(fake: ReturnType<typeof makeFakeService>, projectId: string | undefined) {
    let api: SessionListState | undefined;
    function Harness() {
        api = useSessionList({service: fake.service, projectId});
        return null;
    }
    act(() => {
        TestRenderer.create(React.createElement(Harness));
    });
    return () => api!;
}

describe('useSessionList 刷新时机（T-M7）', () => {
    it('挂载即聚焦拉取一次，列表落位', async () => {
        const fake = makeFakeService();
        const api = mountList(fake, 'p1');
        // mock 的 useFocusEffect 在挂载 effect 里执行回调，等价首次聚焦。
        await act(async () => {});
        expect(fake.list).toHaveBeenCalledTimes(1);
        expect(api().sessions.map(session => session.id)).toEqual(['s1', 's2']);
    });

    it('再次聚焦重拉一次', async () => {
        const fake = makeFakeService();
        mountList(fake, 'p1');
        await act(async () => {});
        const before = fake.list.mock.calls.length;
        const latest = mockFocusCallbacks[mockFocusCallbacks.length - 1];
        await act(async () => {
            latest();
        });
        expect(fake.list.mock.calls.length).toBe(before + 1);
    });

    it('活跃集合成员增加与移除各重拉一次', async () => {
        const fake = makeFakeService();
        const api = mountList(fake, 'p1');
        await act(async () => {});
        const afterMount = fake.list.mock.calls.length;

        fake.setActive(['s1']);
        await act(async () => {
            fake.notify();
        });
        expect(fake.list.mock.calls.length).toBe(afterMount + 1);

        fake.setActive([]);
        await act(async () => {
            fake.notify();
        });
        expect(fake.list.mock.calls.length).toBe(afterMount + 2);
    });

    it('活跃集合成员不变时连续 10 次通知只拉 0 次', async () => {
        const fake = makeFakeService();
        mountList(fake, 'p1');
        await act(async () => {});
        const before = fake.list.mock.calls.length;

        await act(async () => {
            for (let i = 0; i < 10; i++) {
                fake.notify();
            }
        });
        expect(fake.list.mock.calls.length).toBe(before);
    });

    it('中断集合变化：state 逐事件更新但不重拉', async () => {
        const fake = makeFakeService();
        const api = mountList(fake, 'p1');
        await act(async () => {});
        const before = fake.list.mock.calls.length;

        fake.setInterrupted(['s9']);
        await act(async () => {
            fake.notify();
        });
        expect([...api().interruptedIds]).toEqual(['s9']);
        expect(fake.list.mock.calls.length).toBe(before);
    });

    it('会话清单变化通知触发重拉', async () => {
        const fake = makeFakeService();
        mountList(fake, 'p1');
        await act(async () => {});
        const before = fake.list.mock.calls.length;

        // 清单变化经核心事件 → eventService.subscribeSessionChanges 转成重拉：
        // 直接在事件总线上发 SESSION:CREATE，走的就是生产那条链。
        await act(async () => {
            sharedEventBus.publish(EVENT_SESSION_CREATE, {sessionId: 's1', projectId: 'p1'});
        });
        expect(fake.list.mock.calls.length).toBe(before + 1);
    });
});

describe('useSessionList GWT-7 回归：判活只看活跃集合', () => {
    it('run 收尾后 activeIds 即空集（徽标与活跃 meta 随集合收尾，不挂 isCurrent）', async () => {
        const fake = makeFakeService();
        const api = mountList(fake, 'p1');
        await act(async () => {});

        fake.setActive(['s1']);
        await act(async () => {
            fake.notify();
        });
        expect([...api().activeIds]).toEqual(['s1']);

        // 收尾边界：活跃集合回到空——即使该会话仍是「当前会话」也不残留活跃态。
        fake.setActive([]);
        await act(async () => {
            fake.notify();
        });
        expect(api().activeIds.size).toBe(0);
    });

    it('无项目时不拉列表且列表为空', async () => {
        const fake = makeFakeService();
        const api = mountList(fake, undefined);
        await act(async () => {});
        expect(fake.list).not.toHaveBeenCalled();
        expect(api().sessions).toEqual([]);
    });

    it('拉取失败保持旧列表并带回错误', async () => {
        const fake = makeFakeService();
        const api = mountList(fake, 'p1');
        await act(async () => {});
        fake.list.mockImplementationOnce(async () => ({ok: false as const, error: Object.assign(new Error('db'), {key: 'CHAT_CONFLICT'})}));
        let result!: Awaited<ReturnType<SessionListState['reload']>>;
        await act(async () => {
            result = await api().reload();
        });
        expect(result.ok).toBe(false);
        // 上一轮的列表不被失败冲掉。
        expect(api().sessions.map(session => session.id)).toEqual(['s1', 's2']);
    });
});
