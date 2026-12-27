/**
 * T-CA5（mobile 侧）：预览口径 parity —— buildSessionPromptInputAdapter（预览路径）
 * 在 definition 带 customAttach 时，产出的 messages 里含 <extra-info> 块。
 *
 * 预览路径（buildSessionPromptInputAdapter）与真实路径（agent-runner）最终都经
 * prepareUserMessagesForPrompt → wrapUserMessageForLlm，所以只要断言预览路径
 * 注入了 extra-info 块，就能守住「UI 预览与发给模型的提示词在 extra-info 段上一致」。
 *
 * r3-chip-1 / r3-test-1 ④：build 段分段弃权检查点（shouldBail 命中即抛
 * null 哨兵（error-matrix-final R3），后续段不得执行）。这两组用例都**不整体 mock**
 * buildSessionPromptInputAdapter——真跑本文件的分段逻辑，只 mock 最底层 IO
 * （messages.queryByParams / sessionVkv / vfs），段与段的边界用各段内部依赖
 * 的调用与否钉住。
 *
 * fixture 两种形态（r4-app-3：检查点计数不许依赖「组装恰好短路」这个隐形前提）：
 * - **最小形态**（缺省；T-CA5 与「不传 shouldBail」用例）：workplace layout
 *   不开 → assembleWorkplaceDisplay 短路，组装段的 checkpoint 一次都不问；
 *   user 消息无附件 → prepare 内不触 vfs/sessionKkv。
 * - **组装参与形态**（`workplaceFiles` 非空；分段弃权用例）：workplace 块
 *   真开，组装段真跑（规则快照 → evaluateRuleView → file_cache 预取命中 →
 *   逐文件渲染），组装内 checkpoint（快照加载后 1 次 + 每文件 1 次）真实
 *   发生。检查点序号与总数按「build 段界 4 道 + 组装内 1 + N」写死。
 * - **S0 双读形态**（`workplaceStatuses` 混合 full/header + 带附件的历史
 *   消息；S0 双读用例）：组装照上条真跑并分出 `prefixPaths`（仅 full 档）与
 *   `visiblePaths`（全量档），prepare 段照常 hydrate 附件。
 *
 * 替身写法（spec service-composition §10.2）：直调核心 SessionPromptInputManager
 * （R7 编排单源，mobile 壳 buildAdapter 是一行转调）+ 字面量假 deps，不经 runtime / holder。
 */
import {describe, expect, it, jest} from '@jest/globals';
import { TextBlocks } from '@novel-master/core/model/message';
// AgentDefault 已随 agent 存储重写改名（原 DefaultAgentDefinition，G-B 撤桶后收进 model/agent）：经 shim 直连 dist 深文件。
import {ATTACH_PROMPT_CHAR_BUDGET, AgentDefault, SessionPromptInputManager} from '../test-utils/core-shim';
import {bindCoreContainer, type ContainerRegistry} from '../../../packages/core/dist/api/registry/core-container.js';
import type {CoreSet} from '../../../packages/core/dist/api/registry/core-set.port.js';
import {PromptAssembler} from '../../../packages/core/dist/internal/domain/manager/chat/prompt-assembler.manager.js';
import {AttachmentHydrator} from '../../../packages/core/dist/internal/domain/manager/chat/attachment-hydrator.manager.js';
import {PromptBuilder} from '../../../packages/core/dist/internal/domain/manager/prompt/render-prompt.manager.js';
import {DynamicMacrosExpansion} from '../../../packages/core/dist/internal/domain/manager/prompt/expand-dynamic-macros.manager.js';

// 核心取件假登记（di 方案 bindCoreContainer 持有者形态）：对象装配后 SessionPromptInputManager
// 的依赖改类内取值属性（CoreContainer.get），测试把字面量假件登记进假表——条目先于一切，
// 每用例经 makeStubDeps 重灌。
const coreEntries = new Map<string, unknown>();
const rowGetCounts = new Map<string, number>();
const fakeRegistry: ContainerRegistry = {
    get: <K extends keyof CoreSet>(name: K): CoreSet[K] => {
        rowGetCounts.set(name, (rowGetCounts.get(name) ?? 0) + 1);
        const value = coreEntries.get(name);
        if (value === undefined) throw new Error(`测试假登记缺条目：${String(name)}`);
        return value as unknown as CoreSet[K];
    },
    openScoped: () => undefined,
};
bindCoreContainer(fakeRegistry);

// workplaceManager 改内部登记行（rootPath 逐方法首参，不再按根现造）：组装段对行的
// 唯一消费是 evaluateRuleView（快照 miss 必调）——行值进假登记表，evaluateRuleView
// 转 mock 前缀 holder，供各用例设置返回值并承接「workplace 段执行/未执行」观察点。
const mockEvaluateRuleView = jest.fn<(...args: unknown[]) => Promise<unknown>>();

/** 从消息 content（块数组）里拼出纯文本，供断言关键字。 */
function bodyText(content: unknown): string {
    if (
        content == null ||
        !Array.isArray(content)
    ) {
        return '';
    }
    return (content as unknown[])
        .map(block =>
            block != null &&
            typeof block === 'object' &&
            (block as {type?: string}).type === 'text'
                ? String((block as {text?: unknown}).text ?? '')
                : '',
        )
        .join('\n');
}

/** 组装参与形态的规则文件（快照行顺序）；数量直接进入检查点计数公式。 */
const WORKPLACE_FILES = ['/规则/玩法.md', '/规则/文风.md'] as const;

/** 规则文件的展示档位（S0 双读用例要 full 档 + header 档各一）。 */
type WorkplaceStatus = 'full' | 'header' | 'filename';

/** 段界观察点汇总（条目表的 jest 桩引用 + prepare 段入口计数）。 */
type StubDeps = {
    readonly messages: {readonly queryByParams: jest.Mock};
    readonly fileCache: {readonly getMany: jest.Mock};
    readonly prepareEntries: () => number;
};

/**
 * 假登记条目 stub（只搭最底层 IO，段内逻辑全真跑）。对象装配后 manager 依赖改类内
 * 取值属性（CoreContainer.get），原构造参数形状拆成条目：messages / vfs / sessionKkv /
 * promptAssembler / promptBuilder / dynamicMacrosExpansion / workplaceManager /
 * attachmentHydrator / skills 诸槽；workplaceManager 行值的 evaluateRuleView 转 mock
 * holder 承接原观察点，skills 给读切片（本文件无 skillAttach 附件，成员被调即红）。
 *
 * @param options.workplaceFiles 非空时开 workplace 块并让组装段真跑
 *   （r4-app-3）：`workplace.evaluateRuleView` 给出这批 file 行、
 *   `fileCacheRepository.getMany` 直接命中 file_cache 预取（不触 vfs、不排后台
 *   回填），组装内按文件粒度的 checkpoint 检查点因此真实发生。
 * @param options.workplaceStatuses 逐文件覆盖展示档位（缺省全 `full`）。
 *   与 `evaluateRuleView` 的 displayState、`file_cache` 预取键（`{status}:{path}`）
 *   三处同源——档位写错的话 assemble 的 `prefixPaths`/`visiblePaths` 分家就跟着错。
 * @param options.messages 覆盖 `queryByParams` 的返回（缺省一条无附件消息）。
 * @param options.vfsBodies `vfs().read` 的正文表（缺省按 path 现编）。
 *   prepare 侧 attach 附件 hydrate 走「file_cache miss → 读 vfs」这条路。
 */
function makeStubDeps(options?: {
    readonly workplaceFiles?: readonly string[];
    readonly workplaceStatuses?: Readonly<Record<string, WorkplaceStatus>>;
    readonly messages?: readonly unknown[];
    readonly vfsBodies?: Readonly<Record<string, string>>;
}): StubDeps {
    const workplaceFiles = options?.workplaceFiles ?? [];
    const statusOf = (path: string): WorkplaceStatus =>
        options?.workplaceStatuses?.[path] ?? 'full';
    /** 组装段的第一笔输入：快照 miss → evaluateRuleView 的返回值。 */
    const ruleView = {
        rows: workplaceFiles.map(path => ({
            kind: 'file' as const,
            path,
            inclusionMode: 'show' as const,
            displayState: statusOf(path),
        })),
        displayByPath: new Map(
            workplaceFiles.map(path => [path, statusOf(path)] as const),
        ),
    };
    /** file_cache 预取命中（键形如 `{status}:{path}`，与 fileCacheKey 同形）。 */
    const prefetched = new Map(
        workplaceFiles.map(path => [
            `${statusOf(path)}:${path}`,
            JSON.stringify({body: `# ${path}\n规则正文`, mtimeMs: 1000}),
        ]),
    );
    const defaultMessages = [
        {
            id: 'm1',
            sessionId: 's1',
            role: 'user',
            content: TextBlocks.fromText('你好，请记住附加信息'),
            attachments: [],
            hidden: false,
        },
    ];
    // 每用例重灌假登记（上例条目不漏进本例）；workplace 替身的观察线同步清零重设。
    coreEntries.clear();
    rowGetCounts.clear();
    mockEvaluateRuleView.mockReset().mockResolvedValue({ok: true as const, value: ruleView});
    const messages = {
        queryByParams: jest.fn(async () => ({ok: true as const, value: options?.messages ?? defaultMessages})),
    };
    // 只搭 read：prepare 侧 attach hydrate 需要它。刻意**不**给
    // findContentSize —— 真实 VFS 缺该方法时读侧降级回 vfs.read，
    // 这里保持同款降级路径。
    const vfs = {
        read: jest.fn(async (path: string) => ({
            ok: true as const,
            value: {
                content: options?.vfsBodies?.[path] ?? `VFS-BODY ${path}`,
                mtimeMs: 1000,
            },
        })),
        // 附件预算探测（T-A8）：null = 未知长度，预算段保守放行。
        findContentSize: jest.fn(async () => ({ok: true as const, value: null})),
    };
    // skillAttach hydrate（`$技能` 首次引用附全文）已随对象装配改 manager 内部现造
    // SkillsManager；本用例消息无 skillAttach 附件，prepare 惰性预算不会真正调用。
    // prepare 段入口观察点换成 promptAssembler.prepare 包装计数：prepareRuntime 字面量
    // 构造后 build 立即调 promptAssembler.prepare（组装/消息段不读，段界观察点等价）。
    const sessionKkv = {
        get: jest.fn(async () => ({ok: true as const, value: null})),
        set: jest.fn(async () => undefined),
        delete: jest.fn(async () => ({ok: true as const, value: undefined})),
    };
    const promptAssembler = new PromptAssembler();
    const promptPrepare = jest.fn((...args: Parameters<typeof promptAssembler.prepare>) => promptAssembler.prepare(...args));
    // build 恒读的两个新取件口：promptBuilder 给真实现（bundle.input 由它产出，断言钉真实渲染）；
    // skills 给 skillAttach hydrate 的读切片——本文件消息无 skillAttach 附件，切片成员不应被调，
    // 一旦被调直接红（同「读未填槽即抛」的响红口径）。
    coreEntries.set('messageRuntimeService', messages);
    coreEntries.set('vfsManager', vfs);
    coreEntries.set('sessionKkv', sessionKkv);
    // file_cache 域读已收进核心仓储行 fileCacheRepository（workplace 组装的批量预取口，
    // 原 sessionKkv.getMany 的预取观察点随之挪到本行的 getMany）。
    const fileCache = {
        // 单键读（load-or-fill 的缓存探测）：恒未命中 → 保守走原路径填充（与旧 sessionKkv.get 同口径）。
        get: jest.fn(async () => ({ok: true as const, value: null})),
        getMany: jest.fn(async () => ({ok: true as const, value: prefetched})),
        set: jest.fn(async () => ({ok: true as const, value: undefined})),
    };
    coreEntries.set('fileCacheRepository', fileCache);
    // workplaceManager 内部行（零参真行，rootPath 逐方法首参）：本链路唯一消费
    // evaluateRuleView，行值转 mock holder；组装段执行与否落在它的调用计数上。
    coreEntries.set('workplaceManager', {
        evaluateRuleView: (...args: unknown[]) => mockEvaluateRuleView(...args),
    });
    // attachmentHydrator 内部行（构造参数整改后零参真行）：hydrate 逻辑真跑，
    // 逐消息状态经 round 参数回传 runtime（vfs / sessionKkv / skills 均为上方假件）。
    coreEntries.set('attachmentHydrator', new AttachmentHydrator());
    coreEntries.set('promptAssembler', {prepare: promptPrepare});
    coreEntries.set('promptBuilder', new PromptBuilder());
    // 版本管理器：文件缓存 meta 探测（stat）在替身里走失败分支 → 保守放行原路径（与旧无探测行为一致）。
    coreEntries.set('vfsVersionManager', {stat: jest.fn(async () => ({ok: false as const, error: new Error('no version in stub')}))});
    // customAttach 宏展开口（无依赖、无内存状态）：给真实例，extra-info 展开语义照真。
    coreEntries.set('dynamicMacrosExpansion', new DynamicMacrosExpansion());
    coreEntries.set('skillManager', {
        queryValidSkillByProjectId: () => { throw new Error('测试假登记：skillManager.queryValidSkillByProjectId 不应被调（无 skillAttach 附件）'); },
        queryByLocation: () => { throw new Error('测试假登记：skillManager.queryByLocation 不应被调（无 skillAttach 附件）'); },
    });
    return {
        messages,
        fileCache,
        prepareEntries: () => promptPrepare.mock.calls.length,
    };
}

describe('buildSessionPromptInputAdapter (T-CA5 mobile)', () => {
    it('definition.prompts.customAttach 非空时预览路径 messages 含 <extra-info> 块', async () => {
        const deps = makeStubDeps();
        const baseDefinition =
            AgentDefault.build('extra-info-agent');
        // 与 domain prompts.customAttach 对齐；wrap 阶段在 </user-ops> 后注入 <extra-info>。
        const definition = {
            ...baseDefinition,
            prompts: {
                ...baseDefinition.prompts,
                customAttach: '这是常驻附加信息：优先级最高',
            },
        };

        const bundleResult = await new SessionPromptInputManager().build(
            {projectId: 'p1', sessionId: 's1'},
            definition,
        )
        if (!bundleResult.ok) throw bundleResult.error;
        const bundle = bundleResult.value;
        if (bundle == null) throw new Error('expected non-null bundle');

        const userBody = bundle.ctx.messages
            .filter(m => m.role === 'user')
            .map(m => bodyText(m.content))
            .join('\n');

        expect(userBody).toMatch(/<extra-info>/);
        expect(userBody).toMatch(/这是常驻附加信息：优先级最高/);
    });
});

describe('buildSessionPromptInputAdapter 分段弃权检查点（r3-test-1 ④）', () => {
    /**
   * 段序（与实现一一对应，含组装段内部检查点）：resolve agent → messages →
   * workplace（组装内：快照加载后 1 次 + 每文件 1 次）→ prepare。
   *
   * 检查点序号（N = {@link WORKPLACE_FILES} 的个数）：
   * 1 = resolve 后；2 = messages 后；3..(2+N) = 组装内；
   * (4+N) = 组装段后（build 的第三道段界）；(5+N) = prepare 后（第四道）。
   * 组装真跑 ⇒ 序号与总数都含这 N 次逐文件检查，不随「组装短路」漂移。
   */
    const N = WORKPLACE_FILES.length;
    /** 组装内检查点数：快照加载后 1 次 + 每文件 1 次。 */
    const ASSEMBLY_CHECKPOINTS = N + 1;
    /** 恒假弃权开关下一轮问过的检查点总数 = build 段界 4 道 + 组装内。 */
    const TOTAL_CHECKPOINTS = 4 + ASSEMBLY_CHECKPOINTS;

    /** 组装参与形态的 deps（开 workplace 块；见文件头 fixture 形态说明）。 */
    const makeBailDeps = (): StubDeps =>
        makeStubDeps({workplaceFiles: WORKPLACE_FILES});

    const makeBailDefinition = () => {
        const base = AgentDefault.build('bail-agent');
        // 显式开 workplace 块：不这样的话组装短路、检查点只剩 build 的 4 道，
        // 断言含义就跟着 fixture 形态跑了（r4-app-3）。
        return {...base, prompts: {...base.prompts, workplace: '【工作区】'}};
    };

    const buildWithBailAt = async (bailAtCall: number) => {
        const deps = makeBailDeps();
        const definition = makeBailDefinition();
        let calls = 0;
        const observed = {
            queryByParams: () => (deps.messages.queryByParams as jest.Mock).mock.calls.length,
            // 组装段对 workplaceManager 行的唯一消费：evaluateRuleView（快照 miss 必调）。
            workplace: () => mockEvaluateRuleView.mock.calls.length,
            // build 跑组装段时取过 vfsManager 行（旧口径是取过 vfs 造实例行一次）。
            vfs: () => rowGetCounts.get('vfsManager') ?? 0,
            // prepare 段入口：prepareRuntime 字面量构造时读一次 deps.skills。
            prepare: () => deps.prepareEntries(),
            // 组装段的 file_cache 批量预取次数（> 0 即证明组装真跑进了文件循环）。
            prefetch: () =>
                (deps.fileCache.getMany as jest.Mock).mock.calls.length,
        };
        const shouldBail = () => {
            calls += 1;
            return calls === bailAtCall;
        };
        const promise = new SessionPromptInputManager().build(
            {projectId: 'p1', sessionId: 's1'},
            definition,
            {shouldBail},
        );
        return {promise, observed, bailCalls: () => calls};
    };

    it('弃权开关恒假：build 走完全程，全部检查点各问一次', async () => {
        const deps = makeBailDeps();
        const definition = makeBailDefinition();
        const shouldBail = jest.fn(() => false);
        const bundleResult = await new SessionPromptInputManager().build(
            {projectId: 'p1', sessionId: 's1'},
            definition,
            {shouldBail},
        )
        if (!bundleResult.ok) throw bundleResult.error;
        const bundle = bundleResult.value;
        if (bundle == null) throw new Error('expected non-null bundle');
        expect(bundle.input).toBeDefined();
        // 构成：build 的四道段界检查点（resolve 后 / messages 后 / 组装后 /
        // prepare 后）+ 组装内 checkpoint（快照加载后 1 次 + 每文件 1 次）。
        // 本夹具 N=2，实测总数 = 4 + 3 = 7（开块前是 4）。
        expect(shouldBail).toHaveBeenCalledTimes(TOTAL_CHECKPOINTS);
        // 前提：组装段真的跑了（否则总数退化成 4，断言就不表达「组装参与」了）。
        // 计数落在组装段对 workplaceManager 行的唯一消费 evaluateRuleView 上。
        expect(mockEvaluateRuleView).toHaveBeenCalledTimes(1);
        expect(deps.fileCache.getMany as jest.Mock).toHaveBeenCalledTimes(1);
    });

    it('第 1 段翻真（agent 解析后）：返回 null 哨兵，消息段未执行', async () => {
        const {promise, observed} = await buildWithBailAt(1);
        const r = await promise;
        expect(r.ok && r.value === null).toBe(true);
        expect(observed.queryByParams()).toBe(0);
        expect(observed.prefetch()).toBe(0);
    });

    it('第 2 段翻真（消息拉取后）：弃权，workplace 段未执行', async () => {
        const {promise, observed} = await buildWithBailAt(2);
        const r = await promise;
        expect(r.ok && r.value === null).toBe(true);
        expect(observed.queryByParams()).toBe(1);
        expect(observed.workplace()).toBe(0);
        expect(observed.prepare()).toBe(0);
        expect(observed.prefetch()).toBe(0);
    });

    it('第 3 段翻真（workplace 组装后）：弃权，prepare 段未执行', async () => {
        // 第 (4+N) 次 = 组装内检查点问完之后、build 的第三道段界。
        const {promise, observed} = await buildWithBailAt(4 + N);
        const r = await promise;
        expect(r.ok && r.value === null).toBe(true);
        expect(observed.workplace()).toBe(1);
        expect(observed.vfs()).toBe(1);
        // 前提：组装真跑进了文件循环（否则这道「组装后」的段界是空的）。
        expect(observed.prefetch()).toBe(1);
        // prepare 的入参（含 coreSkills 引用）整段未求值
        expect(observed.prepare()).toBe(0);
    });

    it('第 4 段翻真（prepare 后）：弃权，layout 组装段未执行', async () => {
        // 第 (5+N) 次 = prepare 跑完、build 的第四道（最后一道）段界。
        const {promise, observed, bailCalls} = await buildWithBailAt(5 + N);
        const r = await promise;
        expect(r.ok && r.value === null).toBe(true);
        expect(observed.prepare()).toBe(1);
        expect(observed.prefetch()).toBe(1);
        // 只问了 5+N 次（= 4 道段界 + 组装内 1+N）：第 4 道段界之后没有 layout
        // 段的检查点，也没有落库式副作用。
        expect(bailCalls()).toBe(TOTAL_CHECKPOINTS);
    });

    it('不传 shouldBail：行为不变（预览等非 chip 消费方不受弃权影响）', async () => {
        const deps = makeStubDeps();
        const definition = AgentDefault.build('plain-agent');
        const bundleResult = await new SessionPromptInputManager().build(
            {projectId: 'p1', sessionId: 's1'},
            definition,
        )
        if (!bundleResult.ok) throw bundleResult.error;
        const bundle = bundleResult.value;
        if (bundle == null) throw new Error('expected non-null bundle');
        // rawMessages 字段随读口薄壳退役收掉（CR r2 finding 1，与 desktop 同款）：
        // 可见消息口径改看组装产物 ctx.messages（单条可见消息 prepare 后仍 1 进 1 出）。
        expect(bundle.ctx.messages).toHaveLength(1);
        expect(bundle.input).toBeDefined();
    });
});

/**
 * S0 双读接线（d-s0/G-1）：三处装配点（agent-runner / desktop / mobile
 * 的 session-prompt-input）都靠这两个字段把 assemble 的产物交给 prepare——
 * `seenPaths: prefixPaths`（仅 full 档，attach 去重）、`workplaceSeenPaths:
 * visiblePaths`（全量可见档，workplace 省略判定）。接线正确但**零断言**时，
 * 删掉任一字段全部照绿，workplaceSeen 静默回落 seenPaths（只含 full 档），
 * G6 修的洞以静默倒退回归。
 *
 * 本用例不整体 mock buildSessionPromptInputAdapter：stub deps 的
 * `evaluateRuleView` 产出 full 档 + header 档各一，让组装真分家，再由
 * `queryByParams` 返回带附件的历史消息，看 prepare 后的附件正文。
 * 删掉任一接线字段，断言①/② 之一必红。
 */
/**
 * T-A8（mobile 侧）：附件预算降级 parity —— 预览链与实发链同一口径。
 *
 * 预算降级此前只在 core 的 prepare 单测里钉过，双端 service 侧零断言，实现方
 * 以「一致性由 prepare 单源结构性保证」判过。本用例把结构性保证**落成一条会红
 * 的断言**：超大文本附件经 buildSessionPromptInputAdapter（预览路径）产出后，attach
 * XML 必须是 filename 档 + 「文件过长，可用 read 配合 offset/limit 分段读取」
 * 引导文案，且不得残留正文——真发链（agent-runner）走同一个 prepare，出现分歧
 * 时这条会红。
 */
describe('buildSessionPromptInputAdapter 附件预算降级 parity（T-A8）', () => {
    /** 预览路径要 hydrate 的超大附件路径。 */
    const HUGE_PATH = '/huge.md';
    /**
   * 超预算正文长度 = 预算 + 1。
   *
   * 预算来源：core `ATTACH_PROMPT_CHAR_BUDGET`（public 子路径已导出），
   * 直接引用常量——预算值若调整，这里自动跟随，不会以「不降级」红脸告警。
   */
    const OVER_BUDGET_BODY = 'H'.repeat(ATTACH_PROMPT_CHAR_BUDGET + 1);

    it('超预算文本附件在预览路径降级为 filename 档引导文案（与实发链同口径）', async () => {
        const deps = makeStubDeps({
            messages: [
                {
                    id: 'm1',
                    sessionId: 's1',
                    role: 'user',
                    content: TextBlocks.fromText('帮我看看这个附件'),
                    hidden: false,
                    // content: null ⇒ prepare 走 file_cache miss → 读 vfs 的首次全文路径。
                    attachments: [
                        {
                            name: HUGE_PATH,
                            source: 'attach',
                            type: 'text',
                            content: null,
                            path: HUGE_PATH,
                        },
                    ],
                },
            ],
            vfsBodies: {[HUGE_PATH]: OVER_BUDGET_BODY},
        });
        const definition = AgentDefault.build('budget-agent');

        const bundleResult = await new SessionPromptInputManager().build(
            {projectId: 'p1', sessionId: 's1'},
            definition,
        )
        if (!bundleResult.ok) throw bundleResult.error;
        const bundle = bundleResult.value;
        if (bundle == null) throw new Error('expected non-null bundle');

        const attachXml = bundle.ctx.messages[0]?.attachments?.[0]?.content ?? '';
        // ① 降级文案：与实发链同一份 OVERSIZED_ATTACH_NOTE。
        expect(attachXml).toMatch(/文件过长，可用 read 配合 offset\/limit 分段读取/);
        // ② display 强制 filename 档（action JSON 里的 display 字段）。
        expect(attachXml).toMatch(/"display": "filename"/);
        // ③ 正文确实没进 XML（否则「降级」只是加了一句提示，白烧 token）。
        expect(attachXml).not.toContain('HHH');
        // ④ 包裹后的消息体里同样能看到降级文案（预览渲染消费的就是它）。
        expect(bodyText(bundle.ctx.messages[0]?.content)).toMatch(
            /文件过长，可用 read 配合 offset\/limit 分段读取/,
        );
    });
});

describe('buildSessionPromptInputAdapter S0 双读接线（d-s0/G-1）', () => {
    /** 复用既有 harness 的路径常量：一个 full 档、一个 header 档。 */
    const FULL_PATH = WORKPLACE_FILES[0];
    const HEADER_PATH = WORKPLACE_FILES[1];

    it('workplace 附件被省略（visiblePaths 已接线）、attach 附件拿到全文（prefixPaths 只吃 full 档）', async () => {
        const deps = makeStubDeps({
            workplaceFiles: WORKPLACE_FILES,
            workplaceStatuses: {[FULL_PATH]: 'full', [HEADER_PATH]: 'header'},
            messages: [
                {
                    id: 'wp1',
                    sessionId: 's1',
                    role: 'user',
                    content: TextBlocks.fromText('历史 workplace 附件'),
                    hidden: false,
                    attachments: [
                        {
                            name: HEADER_PATH,
                            source: 'workplace',
                            type: 'text',
                            content: null,
                            path: HEADER_PATH,
                        },
                    ],
                },
                {
                    id: 'at1',
                    sessionId: 's1',
                    role: 'user',
                    content: TextBlocks.fromText('再引一次'),
                    hidden: false,
                    attachments: [
                        {
                            name: HEADER_PATH,
                            source: 'attach',
                            type: 'text',
                            content: null,
                            path: HEADER_PATH,
                        },
                    ],
                },
            ],
            vfsBodies: {[HEADER_PATH]: 'HEADER-BODY'},
        });
        const baseDefinition = AgentDefault.build('s0-agent');
        // 显式开 workplace 块：不开则组装短路，两集合恒为 []，本用例没有牙齿。
        const definition = {...baseDefinition, prompts: {...baseDefinition.prompts, workplace: '【工作区】'}};

        const bundleResult = await new SessionPromptInputManager().build(
            {projectId: 'p1', sessionId: 's1'},
            definition,
        )
        if (!bundleResult.ok) throw bundleResult.error;
        const bundle = bundleResult.value;
        if (bundle == null) throw new Error('expected non-null bundle');

        const [workplaceMsg, attachMsg] = bundle.ctx.messages;
        // ① workplace 侧读 workplaceSeen（= visiblePaths，全量可见档）：header
        //    档也命中 ⇒ 省略（content 置空，wrap 时不重复注入）。
        expect(workplaceMsg?.attachments?.[0]?.content).toBe('');
        // ② attach 侧读 seen（= prefixPaths，仅 full 档）：header 档不在其中
        //    ⇒ 拿全文，而不是 alreadyReferenced 短提示。
        const attachBody = attachMsg?.attachments?.[0]?.content ?? '';
        expect(attachBody).toContain('HEADER-BODY');
        expect(attachBody).not.toContain('alreadyReferenced');
    });
});
