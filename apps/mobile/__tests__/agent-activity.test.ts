import {readFileSync} from 'fs';
import {join} from 'path';
import {EVENT_AGENT_RUN_FAILED, EVENT_AGENT_RUN_FINISHED, EVENT_AGENT_RUN_STARTED} from '@novel-master/core/model/events';
import {SimpleEventBus} from '@novel-master/core/common';
import {CoreServices} from '@novel-master/core/registry';
import {Container} from '@/lib/container';
import {SessionStreamUnitManager} from '@/lib/service/chat/impl/session-stream-unit-manager.service';

// 对象装配改道（原 lib/manager 模块级单例随换名转发退役）：进程级 Agent 运行标记经核心
// 常驻行取（计数跨 install 换代保留）；写入口（increment/decrement/setActive）只在核心行
// 全类型上（手机端 ServiceSet 的行类型是 isActive/subscribe 窄切片）。
const agentActivity = CoreServices.get('agentActivityService');

describe('agent-activity', () => {
    afterEach(() => {
        agentActivity.setActive(false);
    });

    describe('refcount', () => {
        it('increment 后 agentActivity.isActive 为 true', () => {
            expect(agentActivity.isActive()).toBe(false);
            agentActivity.increment();
            expect(agentActivity.isActive()).toBe(true);
        });

        it('decrement 至 0 后 agentActivity.isActive 为 false', () => {
            agentActivity.increment();
            agentActivity.decrement();
            expect(agentActivity.isActive()).toBe(false);
        });

        it('多次 increment 需等量 decrement 才回落', () => {
            agentActivity.increment();
            agentActivity.increment();
            expect(agentActivity.isActive()).toBe(true);

            agentActivity.decrement();
            expect(agentActivity.isActive()).toBe(true);

            agentActivity.decrement();
            expect(agentActivity.isActive()).toBe(false);
        });

        it('decrement 在计数为 0 时幂等', () => {
            agentActivity.decrement();
            agentActivity.decrement();
            expect(agentActivity.isActive()).toBe(false);
        });

        it('refcount 变化会通知订阅者', () => {
            const listener = jest.fn();
            const unsubscribe = agentActivity.subscribe(listener);

            agentActivity.increment();
            expect(listener).toHaveBeenCalledWith(true);

            agentActivity.decrement();
            expect(listener).toHaveBeenCalledWith(false);

            unsubscribe();
        });

        it('嵌套 increment 仅在首次与末次 decrement 时通知', () => {
            const listener = jest.fn();
            agentActivity.subscribe(listener);

            agentActivity.increment();
            agentActivity.increment();
            expect(listener).toHaveBeenCalledTimes(1);
            expect(listener).toHaveBeenLastCalledWith(true);

            agentActivity.decrement();
            expect(listener).toHaveBeenCalledTimes(1);

            agentActivity.decrement();
            expect(listener).toHaveBeenCalledTimes(2);
            expect(listener).toHaveBeenLastCalledWith(false);
        });
    });

    describe('agentActivity.setActive（废弃兼容）', () => {
        it('会通知订阅者', () => {
            const listener = jest.fn();
            const unsubscribe = agentActivity.subscribe(listener);

            agentActivity.setActive(true);
            expect(agentActivity.isActive()).toBe(true);
            expect(listener).toHaveBeenCalledWith(true);

            agentActivity.setActive(false);
            expect(listener).toHaveBeenCalledWith(false);

            unsubscribe();
            listener.mockClear();
            agentActivity.setActive(true);
            expect(listener).not.toHaveBeenCalled();
        });

        it('覆盖 refcount 状态', () => {
            agentActivity.increment();
            agentActivity.increment();
            agentActivity.setActive(false);
            expect(agentActivity.isActive()).toBe(false);

            agentActivity.setActive(true);
            agentActivity.decrement();
            expect(agentActivity.isActive()).toBe(false);
        });
    });

    // T-P7 守卫的前置：refcount 的增减放完全由 SessionStreamUnitManager 独占
    // （原 AgentRunManager 的契约原样吸收），生命周期（受理/事件收尾/finally
    // 早退）任一环节都不得漏发或双发。
    describe('T-P7 守卫：refcount 单一归属（Manager 是唯一触发方）', () => {
        function createManagerHarness() {
            const eventBus = new SimpleEventBus();
            const sessions = {
                get: jest.fn(async (sessionId: string) => ({
                    id: sessionId,
                    title: `会话-${sessionId}`,
                })),
            };
            const projects = {
                get: jest.fn(async (projectId: string) => ({
                    id: projectId,
                    name: `项目-${projectId}`,
                })),
            };
            const runAgentTurn = jest.fn(
                async () => new Promise<void>(() => undefined), // 挂起，终态由测试驱动事件模拟
            );
            // runRepository（R14 收口：受理门禁/在途判定/写通/水合的通道）替身：T-P7 只钉
            // refcount 生命周期，受理门禁恒放行、持久层触达全数收桩。
            const runRepository = {
                canAcceptRun: jest.fn(() => true),
                isRunActive: jest.fn(() => false),
                acceptRun: jest.fn(),
                markRunStarted: jest.fn(),
                recordRunState: jest.fn(),
                // 构造参数整改：持久化段原由 runStateService 开关门禁，现恒触达——
                // 补齐三个此前被门挡住的桩成员（断言面不变，桩而已）。
                writeThroughRunState: jest.fn(),
                settleRunState: jest.fn(),
                writeSessionFinalRate: jest.fn(),
                flushRunState: jest.fn(),
                forgetRunState: jest.fn(),
                hydrateRunStates: jest.fn(async () => []),
                abortRun: jest.fn(),
            };
            // 对象装配改道（原构造注入 deps）：服务假件逐名登记进登记表，构造只留数据参数（空 params）。
            Container.register('eventBus', eventBus as never);
            Container.register('sessions', sessions as never);
            Container.register('projects', projects as never);
            Container.register('notifications', {registerTapHandling: jest.fn(() => jest.fn()), navigateToChatTab: jest.fn(), startKeepAliveService: jest.fn(async () => undefined), stopKeepAliveService: jest.fn(async () => undefined), notifyRunFinished: jest.fn(async () => undefined)} as never);
            Container.register('agentRunManager', {run: runAgentTurn} as never);
            Container.register('runRepository', runRepository as never);
            // 消息读口（settle 后 kickTailReloadQuietly 回源）：T-P7 只钉 refcount，
            // 给空尾读口让回源空转。
            Container.register('messages', {listBySessionTail: jest.fn(async () => ({kind: 'completed' as const, value: []}))} as never);
            Container.register('streamUnitTuning', {yieldQuantum: async () => undefined} as never);
            Container.register('tokenEstimatorFactory', {createForSession: () => null});
            const manager = new SessionStreamUnitManager();
            manager.markHydrated();
            return {eventBus, runAgentTurn, manager};
        }

        /** 等待 fire-and-forget promise 链（catch+finally）收敛。 */
        async function flushAsync(): Promise<void> {
            await new Promise(resolve => setTimeout(resolve, 0));
        }

        afterEach(() => {
            agentActivity.setActive(false);
        });

        it('受理即活跃；FINISHED 事件收尾后归零', () => {
            const h = createManagerHarness();
            try {
                expect(h.manager.startRun('a', 'p', 'hi').ok).toBe(true);
                // 受理路径同步 increment——RUN_STARTED 之前守卫就必须生效
                expect(agentActivity.isActive()).toBe(true);

                h.eventBus.publish(EVENT_AGENT_RUN_STARTED, {
                    sessionId: 'a',
                    projectId: 'p',
                    runId: 'r1',
                });
                expect(agentActivity.isActive()).toBe(true); // STARTED 不碰 refcount

                h.eventBus.publish(EVENT_AGENT_RUN_FINISHED, {
                    sessionId: 'a',
                    projectId: 'p',
                    runId: 'r1',
                    stopReason: 'done',
                });
                expect(agentActivity.isActive()).toBe(false);
            } finally {
                h.manager.dispose();
            }
        });

        it('FAILED 事件收尾后同样归零（备份/云同步守卫随之解除）', () => {
            const h = createManagerHarness();
            try {
                h.manager.startRun('a', 'p', 'hi');
                h.eventBus.publish(EVENT_AGENT_RUN_STARTED, {
                    sessionId: 'a',
                    projectId: 'p',
                    runId: 'r1',
                });
                h.eventBus.publish(EVENT_AGENT_RUN_FAILED, {
                    sessionId: 'a',
                    projectId: 'p',
                    runId: 'r1',
                    error: 'boom',
                });
                expect(agentActivity.isActive()).toBe(false);
            } finally {
                h.manager.dispose();
            }
        });

        it('RUN_STARTED 未达即抛错时 finally 早退也归零', async () => {
            const h = createManagerHarness();
            h.runAgentTurn.mockRejectedValue(new Error('early boom'));
            try {
                h.manager.startRun('a', 'p', 'hi');
                expect(agentActivity.isActive()).toBe(true);

                await flushAsync();
                expect(agentActivity.isActive()).toBe(false);
                // finally 兜底直接销毁单元出表（snapshot 归 null）
                expect(h.manager.snapshot('a')).toBe(null);
            } finally {
                h.manager.dispose();
            }
        });

        it('跨会话并行时归零发生在最后一个 run 收尾（守卫覆盖整个活跃窗口）', () => {
            const h = createManagerHarness();
            try {
                h.manager.startRun('a', 'p', '1');
                h.manager.startRun('b', 'p', '2');
                expect(agentActivity.isActive()).toBe(true);

                h.eventBus.publish(EVENT_AGENT_RUN_STARTED, {
                    sessionId: 'a',
                    projectId: 'p',
                    runId: 'r1',
                });
                h.eventBus.publish(EVENT_AGENT_RUN_STARTED, {
                    sessionId: 'b',
                    projectId: 'p',
                    runId: 'r2',
                });

                h.eventBus.publish(EVENT_AGENT_RUN_FINISHED, {
                    sessionId: 'a',
                    projectId: 'p',
                    runId: 'r1',
                    stopReason: 'done',
                });
                // A 结束但 B 仍在跑：备份/云同步仍须被拦
                expect(agentActivity.isActive()).toBe(true);

                h.eventBus.publish(EVENT_AGENT_RUN_FAILED, {
                    sessionId: 'b',
                    projectId: 'p',
                    runId: 'r2',
                    error: 'boom',
                });
                expect(agentActivity.isActive()).toBe(false);
            } finally {
                h.manager.dispose();
            }
        });

        it('渲染层/单元不碰 refcount（静态约束：源码不含计数 API）', () => {
            // 单一归属的可执行锁定：屏幕组合层与消息 hook、单元本体都不得调用
            // increment/decrement/setActive——计数只能由 Manager 的
            // 受理/事件/finally 三条路径改动（Step 7 起旧 hook 已删，清单换成
            // 现存的等价消费面）。
            const lifecycleSources = [
                join(__dirname, '../src/components/chat/ChatTabProvider.tsx'),
                join(__dirname, '../src/lib/hooks/chat/useChatTabMessages.ts'),
                join(__dirname, '../src/lib/service/chat/impl/session-stream-unit.ts'),
            ];
            for (const sourcePath of lifecycleSources) {
                const source = readFileSync(sourcePath, 'utf8');
                // 匹配调用形状；只读视图（agentActivity.isActive / agentActivity.subscribe）
                // 与注释里的提及不算碰计数。导入面共用一个 `agentActivity`，故只认调用。
                expect(source).not.toMatch(/\bagentActivity\.(?:increment|decrement|setActive)\s*\(/);
            }
        });
    });
});
