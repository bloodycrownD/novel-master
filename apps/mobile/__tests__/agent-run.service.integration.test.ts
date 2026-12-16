import {describe, expect, it, jest} from '@jest/globals';
import {AppError, AppErrorOps, ErrorMessage} from '@novel-master/core/common';

import {coreT} from '@/lib/utils/i18n/core';
import {CoreServices} from '@novel-master/core/registry';
import {Container} from '@/lib/container';

/**
 * mobile run 服务薄壳的转调与错误透传契约（integration 语义随 R14「存储收回
 * 核心」收窄）：core turnService 构造期自建 conn 仓储链（SqliteVfsEntryRepository
 * / SqliteSavedModelRepository 等，裁决②），mobile Jest 的 op-sqlite 全局桩造不出
 * 真连接，端到端 gate 链路无法在本套件成立——空输入拦截的判定矩阵（含 tail 末条
 * 角色判定、放行路径不误 append 消息）由 core
 * test/service/agent/run-agent-turn.test.ts（AGENT_MESSAGE_EMPTY 段）承接。
 *
 * 本套件锁 mobile 壳侧契约：scope/options 逐字透传（含 onRunFailed 回调挂接）、
 * 已知失败沿 Result.err 原样上行且用户可见文案经 core 翻译单源解析为中文。
 */

describe('runAgentTurnAdapter integration', () => {
    it('run 透传 scope 与 options（onRunFailed 日志增强回调挂到 core 回调契约上）', async () => {
        const run = jest.fn(async (_scope: unknown, _input: string, options: {onRunFailed?: (ctx: unknown) => void}) => {
            // core 按回调契约触发失败通知：壳的日志增强不得抛错中断 run 链。
            options.onRunFailed?.({stage: 'probe', scope: _scope, error: new Error('probe')});
            return {ok: true as const, value: {}};
        });
        // 对象装配改道（原 new AgentRunService({agentTurn})；同层依赖整改②后 onRunFailed
        // 日志增强随 run 本体上移 agentRunManager 行）：核心行 agentTurn 登记假件，
        // 取 agentRun 行走真链路（壳 → agentRunManager → agentTurn），断言面保持打在
        // core 回调契约（注入 onRunFailed）上。
        CoreServices.register('agentTurnService', {run} as never);
        const service = Container.get('agentRun');

        const result = await service.run({projectId: 'p', sessionId: 's'}, '', {
            allowResumeWithoutInput: true,
        });

        expect(result.ok).toBe(true);
        // scope 与 options 原样透传；manager 注入自己的 onRunFailed 增强（保留调用方键）。
        expect(run).toHaveBeenCalledWith(
            {projectId: 'p', sessionId: 's'},
            '',
            expect.objectContaining({allowResumeWithoutInput: true, onRunFailed: expect.any(Function)}),
        );
    });

    it('empty input + last non-user → blocked', async () => {
        // gate 本体（tail 末条非 user 即拦）住 core 前奏；mobile 侧以 core 同款
        // 错误形状驱动桩 turnService，锁错误沿壳上行后用户可见文案不变。
        Container.register('agentRunManager', {
            run: async () => ({ok: false as const, error: new AppError('AGENT_MESSAGE_EMPTY')}),
        } as never);
        const service = Container.get('agentRun');
        // 前奏期空输入拦截是业务失败：沿 Result.err（AppError AGENT_MESSAGE_EMPTY，
        // 自带 code + messageKey）交回，经 core translator 解析后再断言用户可见中文。
        const result = await service.run({projectId: 'p', sessionId: 's'}, '', {allowResumeWithoutInput: true});
        expect(result.ok).toBe(false);
        if (result.ok) throw new Error('预期 Err（空输入必须被拦截）');
        expect(AppErrorOps.is(result.error, 'AGENT_MESSAGE_EMPTY')).toBe(true);
        const descriptor = ErrorMessage.userOf(result.error);
        expect(descriptor).not.toBeNull();
        expect(coreT(descriptor!)).toBe('消息不能为空');
    });
});
