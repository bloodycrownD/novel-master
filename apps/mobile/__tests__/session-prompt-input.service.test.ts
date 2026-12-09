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
 * （messages.listBySession / sessionVkv / vfs），段与段的边界用各段内部依赖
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
 * 替身写法（spec service-composition §10.2）：直调 createSessionPromptInput 工厂 +
 * 字面量假 deps，不经 runtime / holder。
 */
import {describe, expect, it, jest} from '@jest/globals';
import {TextBlocks} from '@novel-master/core/model/chat';
import {ATTACH_PROMPT_CHAR_BUDGET} from '../test-utils/core-shim';
import {DefaultAgentDefinition} from '@novel-master/core/common';

import {createSessionPromptInput} from '@/lib/service/chat/impl/session-prompt-input.service'
import type {SessionPromptInputServiceDeps} from '@/lib/service/chat/port/session-prompt-input.port';

/** 从消息 content（{ blocks: [...] }）里拼出纯文本，供断言关键字。 */
function bodyText(content: unknown): string {
    if (
        content == null ||
        typeof content !== 'object' ||
        !Array.isArray((content as {blocks?: unknown}).blocks)
    ) {
        return '';
    }
    return (content as {blocks: unknown[]}).blocks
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

/** deps 附带的 prepare 段入口观察器（prepare 段构造 prepareRuntime 时才读 coreSkills）。 */
type StubDeps = SessionPromptInputServiceDeps & {readonly prepareEntries: () => number};

/**
 * deps stub（只搭最底层 IO，段内逻辑全真跑）。
 *
 * @param options.workplaceFiles 非空时开 workplace 块并让组装段真跑
 *   （r4-app-3）：`workplace.evaluateRuleView` 给出这批 file 行、
 *   `sessionKkv.getMany` 直接命中 file_cache 预取（不触 vfs、不排后台
 *   回填），组装内按文件粒度的 checkpoint 检查点因此真实发生。
 * @param options.workplaceStatuses 逐文件覆盖展示档位（缺省全 `full`）。
 *   与 `evaluateRuleView` 的 displayState、`file_cache` 预取键（`{status}:{path}`）
 *   三处同源——档位写错的话 assemble 的 `prefixPaths`/`visiblePaths` 分家就跟着错。
 * @param options.messages 覆盖 `listBySession` 的返回（缺省一条无附件消息）。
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
            content: TextBlocks.of('你好，请记住附加信息'),
            attachments: [],
            hidden: false,
        },
    ];
    /** prepare 段入口计数：prepareRuntime 字面量构造时读一次 deps.coreSkills（组装段不读）。 */
    let coreSkillsReads = 0;
    const deps = {
        messages: {
            listBySession: jest.fn(async () => ({kind: 'completed' as const, value: options?.messages ?? defaultMessages})),
        },
        state: {},
        workplace: Object.assign(jest.fn(() => ({
            // 错误通道迁移四期：workplace 读口走 Result。
            evaluateRuleView: jest.fn(async () => ({ok: true as const, value: ruleView})),
        })), {
            // vfs-path-interface §5.2：按业务编号取根的便捷方法（service 走 forSession）。
            forProject: jest.fn(() => ({evaluateRuleView: jest.fn(async () => ({ok: true as const, value: ruleView}))})),
            forSession: jest.fn(() => ({evaluateRuleView: jest.fn(async () => ({ok: true as const, value: ruleView}))})),
        }),
        // 只搭 read：prepare 侧 attach hydrate 需要它。刻意**不**给
        // findContentSize —— 真实 VFS 缺该方法时读侧降级回 vfs.read，
        // 这里保持同款降级路径。
        vfs: jest.fn(() => ({
            read: jest.fn(async (path: string) => ({
                ok: true as const,
                value: {
                    content: options?.vfsBodies?.[path] ?? `VFS-BODY ${path}`,
                    mtimeMs: 1000,
                },
            })),
            // 附件预算探测（T-A8）：null = 未知长度，预算段保守放行。
            findContentSize: jest.fn(async () => ({ok: true as const, value: null})),
        })),
        // skillAttach hydrate 用的技能服务工厂；本用例消息无 skillAttach 附件，
        // prepare 惰性预算不会真正调用，给个空壳工厂即可。经 getter 计数读取次数——
        // prepare 段构造 prepareRuntime 时读一次，组装/消息段不读（段界观察点）。
        get coreSkills() {
            coreSkillsReads += 1;
            return () => ({});
        },
        sessionKkv: {
            get: jest.fn(async () => null),
            getMany: jest.fn(async () => prefetched),
            set: jest.fn(async () => undefined),
            delete: jest.fn(async () => ({ok: true as const, value: undefined})),
            clearSession: jest.fn(async () => undefined),
            listKeys: jest.fn(async () => []),
        },
    } as unknown as SessionPromptInputServiceDeps;
    return Object.assign(deps, {prepareEntries: () => coreSkillsReads});
}

describe('buildSessionPromptInputAdapter (T-CA5 mobile)', () => {
    it('definition.prompts.customAttach 非空时预览路径 messages 含 <extra-info> 块', async () => {
        const deps = makeStubDeps();
        const definition =
            DefaultAgentDefinition.build('extra-info-agent');
        // 与 domain prompts.customAttach 对齐；wrap 阶段在 </user-ops> 后注入 <extra-info>。
        definition.prompts = {
            ...definition.prompts,
            customAttach: '这是常驻附加信息：优先级最高',
        };

        const bundleResult = await createSessionPromptInput(deps).build(
            {projectId: 'p1', sessionId: 's1'},
            definition,
        )
        if (!bundleResult.ok) throw bundleResult.error;
        const bundle = bundleResult.value;;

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
        const definition = DefaultAgentDefinition.build('bail-agent');
        // 显式开 workplace 块：不这样的话组装短路、检查点只剩 build 的 4 道，
        // 断言含义就跟着 fixture 形态跑了（r4-app-3）。
        definition.prompts = {...definition.prompts, workplace: '【工作区】'};
        return definition;
    };

    const buildWithBailAt = async (bailAtCall: number) => {
        const deps = makeBailDeps();
        const definition = makeBailDefinition();
        let calls = 0;
        const observed = {
            listBySession: () => (deps.messages.listBySession as jest.Mock).mock.calls.length,
            // vfs-path-interface §5.2：绑定走 forSession 便捷方法（workplace 本体不再被直调）。
            workplace: () => ((deps.workplace as unknown as {forSession: jest.Mock}).forSession).mock.calls.length,
            vfs: () => (deps.vfs as jest.Mock).mock.calls.length,
            // prepare 段入口：prepareRuntime 字面量构造时读一次 deps.coreSkills。
            prepare: () => deps.prepareEntries(),
            // 组装段的 file_cache 批量预取次数（> 0 即证明组装真跑进了文件循环）。
            prefetch: () =>
                (deps.sessionKkv.getMany as jest.Mock).mock.calls.length,
        };
        const shouldBail = () => {
            calls += 1;
            return calls === bailAtCall;
        };
        const promise = createSessionPromptInput(deps).build(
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
        const bundleResult = await createSessionPromptInput(deps).build(
            {projectId: 'p1', sessionId: 's1'},
            definition,
            {shouldBail},
        )
        if (!bundleResult.ok) throw bundleResult.error;
        const bundle = bundleResult.value;;
        expect(bundle.input).toBeDefined();
        // 构成：build 的四道段界检查点（resolve 后 / messages 后 / 组装后 /
        // prepare 后）+ 组装内 checkpoint（快照加载后 1 次 + 每文件 1 次）。
        // 本夹具 N=2，实测总数 = 4 + 3 = 7（开块前是 4）。
        expect(shouldBail).toHaveBeenCalledTimes(TOTAL_CHECKPOINTS);
        // 前提：组装段真的跑了（否则总数退化成 4，断言就不表达「组装参与」了）。
        // vfs-path-interface §5.2：绑定走 forSession 便捷方法，计数落在它上。
        expect((deps.workplace as unknown as {forSession: jest.Mock}).forSession).toHaveBeenCalledTimes(1);
        expect(deps.sessionKkv.getMany as jest.Mock).toHaveBeenCalledTimes(1);
    });

    it('第 1 段翻真（agent 解析后）：返回 null 哨兵，消息段未执行', async () => {
        const {promise, observed} = await buildWithBailAt(1);
        const r = await promise;
        expect(r.ok && r.value === null).toBe(true);
        expect(observed.listBySession()).toBe(0);
        expect(observed.prefetch()).toBe(0);
    });

    it('第 2 段翻真（消息拉取后）：弃权，workplace 段未执行', async () => {
        const {promise, observed} = await buildWithBailAt(2);
        const r = await promise;
        expect(r.ok && r.value === null).toBe(true);
        expect(observed.listBySession()).toBe(1);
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
        const definition = DefaultAgentDefinition.build('plain-agent');
        const bundleResult = await createSessionPromptInput(deps).build(
            {projectId: 'p1', sessionId: 's1'},
            definition,
        )
        if (!bundleResult.ok) throw bundleResult.error;
        const bundle = bundleResult.value;;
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
 * `listBySession` 返回带附件的历史消息，看 prepare 后的附件正文。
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
                    content: TextBlocks.of('帮我看看这个附件'),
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
        const definition = DefaultAgentDefinition.build('budget-agent');

        const bundleResult = await createSessionPromptInput(deps).build(
            {projectId: 'p1', sessionId: 's1'},
            definition,
        )
        if (!bundleResult.ok) throw bundleResult.error;
        const bundle = bundleResult.value;;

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
                    content: TextBlocks.of('历史 workplace 附件'),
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
                    content: TextBlocks.of('再引一次'),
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
        const definition = DefaultAgentDefinition.build('s0-agent');
        // 显式开 workplace 块：不开则组装短路，两集合恒为 []，本用例没有牙齿。
        definition.prompts = {...definition.prompts, workplace: '【工作区】'};

        const bundleResult = await createSessionPromptInput(deps).build(
            {projectId: 'p1', sessionId: 's1'},
            definition,
        )
        if (!bundleResult.ok) throw bundleResult.error;
        const bundle = bundleResult.value;;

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
