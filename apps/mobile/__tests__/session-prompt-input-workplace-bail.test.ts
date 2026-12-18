/**
 * mobile build 的 workplace 段内中止转换（2026-09-30「停止要等 14 秒」治本）：
 * core 的 WorkplaceDisplayAssembler.assemble 在文件粒度检查点中止（错误通道迁移二期起
 * 沿 Outcome.cancelled/replaced 返回，不再抛 WorkplaceAssemblyAbortedError），
 * build 把它收成统一的 null 哨兵（读口判 null 的判定不变，error-matrix-final R3），
 * 且 shouldBail 判据要真正透传进 assemble（run 起步后组装在第一个文件边界
 * 就死）；fingerprint 必须流进 ctx（估算记忆的键原料）。
 *
 * 组装行为本身（检查点位置/粒度）由 core 的
 * assemble-abort-fingerprint.test.ts 锁定，这里只钉「接线与转换」。
 *
 * 替身写法（spec service-composition §10.2）：直调核心 SessionPromptInputManager
 * （R7 编排单源，mobile 壳 buildAdapter 是一行转调）+ 字面量假 deps，不经
 * runtime / holder。
 */
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import {Result} from '@novel-master/core/common';
import {TextBlocks} from '@novel-master/core/model/chat';
// DefaultAgentDefinition 已随 service-rules R1 收进 internal（G-B 撤桶）：经 shim 直连 dist 深文件。
import {DefaultAgentDefinition, SessionPromptInputManager} from '../test-utils/core-shim';
import {bindCoreContainer, type ContainerRegistry} from '../../../packages/core/dist/api/registry/core-container.js';
import type {CoreSet} from '../../../packages/core/dist/api/registry/core-set.port.js';
import {AttachmentHydrator} from '../../../packages/core/dist/internal/domain/manager/chat/attachment-hydrator.manager.js';
import {PromptAssembler} from '../../../packages/core/dist/internal/domain/manager/chat/prompt-assembler.manager.js';
import {PromptBuilder} from '../../../packages/core/dist/internal/domain/manager/prompt/render-prompt.manager.js';

const mockAssemble = jest.fn<(...args: unknown[]) => Promise<unknown>>();

jest.mock('../../../packages/core/dist/internal/domain/manager/workplace/assemble-workplace-display.manager.js', () => {
    // 真模块整体保留，只把 WorkplaceDisplayAssembler.assemble（编排体直调的组装单点）换成可控桩。
    const actual = jest.requireActual('../../../packages/core/dist/internal/domain/manager/workplace/assemble-workplace-display.manager.js') as typeof import('../../../packages/core/dist/internal/domain/manager/workplace/assemble-workplace-display.manager.js');
    return {
        ...actual,
        WorkplaceDisplayAssembler: {
            ...actual.WorkplaceDisplayAssembler,
            assemble: (...args: unknown[]) => mockAssemble(...args),
        },
    };
});

// 核心取件假登记（di 方案 bindCoreContainer 持有者形态）：对象装配后 SessionPromptInputManager
// 的依赖改类内取值属性（CoreContainer.get），测试把字面量假件登记进假表——条目先于一切，
// 按需覆盖（每用例经 makeStubDeps 重灌）。
const coreEntries = new Map<string, unknown>();
const fakeRegistry: ContainerRegistry = {
    get: <K extends keyof CoreSet>(name: K): CoreSet[K] => {
        const value = coreEntries.get(name);
        if (value === undefined) throw new Error(`测试假登记缺条目：${String(name)}`);
        return value as unknown as CoreSet[K];
    },
    openScoped: () => undefined,
};
bindCoreContainer(fakeRegistry);

/** 组装真源（无状态类）：prepare 全参数驱动，条目给真实例保住 prepare 段真链口径。 */
const promptAssembler = new PromptAssembler();

function makeStubDeps(): void {
    coreEntries.clear();
    // resolve 段仅在不传 definition 时走（本文件全部预传 definition），不装。
    coreEntries.set('messageRuntimeService', {
        listBySession: jest.fn(async () => ({
            kind: 'completed' as const,
            value: [
                {
                    id: 'm1',
                    sessionId: 's1',
                    role: 'user',
                    content: TextBlocks.of('你好'),
                    attachments: [],
                    hidden: false,
                },
            ],
        })),
    });
    // vfs 行是「造实例的函数」条目；workplace 走内部行 workplaceManager、prepare 段
    // hydrator 走内部行 attachmentHydrator（均经类内取值属性现取）——workplaceManager
    // 本文件 assemble 已换成可控桩、不触管理器成员，给纯存根保住取件面；hydrator 给
    // 真实例（纯类无依赖，空附件路径直返回，保住 prepare 段真链口径）；skills 仍需
    // 进表（prepareRuntime 无条件取件）。
    coreEntries.set('vfsManager', {ls: jest.fn(), read: jest.fn()});
    coreEntries.set('workplaceManager', {});
    coreEntries.set('attachmentHydrator', new AttachmentHydrator());
    // skills 行（skillAttach hydrate 用，prepareRuntime 无条件取件）：本文件用例
    // 无 $技能 引用、不触成员，给空清单假件保住取件面。
    coreEntries.set('skillsService', {
        effectiveSkills: jest.fn(async () => Result.ok([])),
        readSkillFile: jest.fn(async () => Result.err(new Error('no skills in stub'))),
        listSkills: jest.fn(async () => ({kind: 'completed' as const, value: []})),
    });
    coreEntries.set('sessionKkv', {
        get: jest.fn(async () => null),
        getMany: jest.fn(async () => new Map()),
        set: jest.fn(async () => undefined),
        delete: jest.fn(async () => ({ok: true as const, value: undefined})),
        clearSession: jest.fn(async () => undefined),
        listKeys: jest.fn(async () => []),
    });
    coreEntries.set('promptAssembler', promptAssembler);
    // llmInput 真源（无依赖无状态类，与 promptAssembler 同款真实例口径）。
    coreEntries.set('promptBuilder', new PromptBuilder());
}

async function buildManager(scope: {projectId: string; sessionId: string}, definition: ReturnType<typeof workplaceDefinition>, options?: {shouldBail: () => boolean}) {
    return new SessionPromptInputManager().build(scope, definition, options);
}

function workplaceDefinition() {
    const base = DefaultAgentDefinition.build('wp-agent');
    return {
        ...base,
        prompts: {
            ...base.prompts,
            persist: [],
            dynamic: [],
            workplace: '【工作区】',
        },
    };
}

describe('workplace 段内中止的接线与转换（2026-09-30 治本）', () => {
    beforeEach(() => {
        mockAssemble.mockReset();
    });

    it('assemble 弃权（Outcome cancelled/replaced）→ build 返回 null 哨兵', async () => {
        // 错误通道迁移二期起 core assemble 沿 Outcome.cancelled/replaced 返回中止；
        // error-matrix-final R3：build 收成 null 哨兵（弃权走返回值不走异常）。
        mockAssemble.mockResolvedValue({kind: 'replaced'});
        makeStubDeps();
        const r = await buildManager(
            {projectId: 'p', sessionId: 's'},
            workplaceDefinition(),
            {shouldBail: () => false},
        );
        expect(r.ok && r.value === null).toBe(true);
    });

    it('shouldBail 判据透传进 assemble 的 checkpoint（run 起步即死在文件边界）', async () => {
        mockAssemble.mockResolvedValue({
            kind: 'completed',
            value: {
                workplaceDisplay: 'x',
                prefixPaths: [],
                visiblePaths: [],
                fingerprint: 'fp-1',
            },
        });
        let stopRequested = false;
        makeStubDeps();
        await buildManager(
            {projectId: 'p', sessionId: 's'},
            workplaceDefinition(),
            {shouldBail: () => stopRequested},
        );
        const options = mockAssemble.mock.calls[0]?.[2] as
            | {checkpoint?: () => unknown}
            | undefined;
        expect(options?.checkpoint).toBeInstanceOf(Function);
        // 二期后判据返回 Interrupt：未命中 null、命中 {kind:'replaced'}。
        expect(options?.checkpoint?.()).toBeNull();
        stopRequested = true;
        expect(options?.checkpoint?.()).toEqual({kind: 'replaced'});
    });

    it('assemble 产出的 fingerprint 流进 ctx（估算记忆的键原料）', async () => {
        mockAssemble.mockResolvedValue({
            kind: 'completed',
            value: {
                workplaceDisplay: '前缀',
                prefixPaths: [],
                visiblePaths: [],
                fingerprint: 'fp-abc',
            },
        });
        makeStubDeps();
        const bundleResult = await buildManager(
            {projectId: 'p', sessionId: 's'},
            workplaceDefinition(),
        )
        if (!bundleResult.ok) throw bundleResult.error;
        const bundle = bundleResult.value;
        if (bundle == null) throw new Error('expected non-null bundle');
        expect(bundle.ctx.workplaceFingerprint).toBe('fp-abc');
    });
});
