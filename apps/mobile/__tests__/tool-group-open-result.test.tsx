/**
 * T-TGO：ToolGroup「结果阅读兜底」渲染分支的产出侧守门（CR-3）。
 *
 * T-TRW1~6 全在消费侧（rows-click），T-TRB 只断言产物字符串存在——若渲染
 * 分支回退（忘输出 data-tool-use-id / 误改 hasResult 条件），那些测试照绿、
 * 真机表现为「卡片能点但没反应」。本组用例直接调用 ToolGroup 取 vnode，
 * 断言每张卡产出的 data-action 与 data-* 键（仿 collapsible-section-classes
 * .test.tsx 的 vnode 直调形态，无 jsdom）。
 */
import type {VNode} from 'preact';

type ToolGroupProps = {
    tools: object[];
    groupKey: string;
    expanded: boolean;
    labels: unknown;
};

type ToolGroupComponent = (props: ToolGroupProps) => VNode;

// runtime 真源在 src/web/**（mobile tsconfig exclude），走 require 引入避开 TS6307。
const {ToolGroup} = require('../src/web/chat-transcript/webview/ui/render/ToolGroup') as {
    ToolGroup: ToolGroupComponent;
};
const {DEFAULT_LABELS} = require('../src/web/chat-transcript/webview/ui/labels') as {
    DEFAULT_LABELS: unknown;
};

/**
 * 取 ToolGroup 里各工具卡的**执行产物** vnode。
 *
 * `tools.map` 产出的 child 若是组件元素（`{type: 函数, props}`），要断言卡片
 * 真实渲染的 data-* 键须再调一层 `type(props)` 展开；卡片逻辑内联进 map 后
 * child 已是最终的 `div` vnode（`type` 为字符串），直接用。
 */
type ItemVNode = {readonly props: Record<string, unknown>};

function itemVNodes(tools: object[]): ItemVNode[] {
    const section = ToolGroup({
        tools,
        groupKey: 'g1',
        expanded: true,
        labels: DEFAULT_LABELS,
    }) as VNode;
    const children = section.props.children as VNode[];
    if (!Array.isArray(children)) {
        throw new Error('ToolGroup children 结构不符合预期');
    }
    return children.map((el) =>
        typeof el.type === 'function'
            ? (el.type as (props: unknown) => VNode)(el.props)
            : el,
    ) as unknown as ItemVNode[];
}

describe('ToolGroup 结果阅读兜底渲染分支 (T-TGO)', () => {
    it('T-TGO1: fs 卡（无专属跳转、有结果正文）→ data-action=open-tool-result + data-tool-use-id', () => {
        const [item] = itemVNodes([
            {toolUseId: 'tu-1', name: 'fs', input: {action: 'ls', path: '/tmp'}, resultContent: '目录列表'},
        ]);
        expect(item.props['data-action']).toBe('open-tool-result');
        expect(item.props['data-tool-use-id']).toBe('tu-1');
        expect(item.props['data-path']).toBeUndefined();
    });

    it('T-TGO2: read 卡（有 filePath）→ open-tool-file，不进兜底', () => {
        const [item] = itemVNodes([
            {toolUseId: 'tu-2', name: 'read', input: {path: '/notes/a.md'}, resultContent: '正文…'},
        ]);
        expect(item.props['data-action']).toBe('open-tool-file');
        expect(item.props['data-path']).toBe('/notes/a.md');
        expect(item.props['data-tool-use-id']).toBeUndefined();
    });

    it('T-TGO3: skill 卡（结果侧 skillRef）→ open-skill，data-* 带域/项目/名，不进兜底', () => {
        const [item] = itemVNodes([
            {
                toolUseId: 'tu-3',
                name: 'skill',
                input: {name: 'demo'},
                status: 'success',
                resultContent: '     1|# 技能正文',
                skillRef: {domain: 'project', projectId: 'p1', name: 'demo'},
            },
        ]);
        expect(item.props['data-action']).toBe('open-skill');
        expect(item.props['data-domain']).toBe('project');
        expect(item.props['data-project-id']).toBe('p1');
        expect(item.props['data-name']).toBe('demo');
        expect(item.props['data-path']).toBeUndefined();
        expect(item.props['data-tool-use-id']).toBeUndefined();
    });

    it('T-TGO3b: tool.skillRef 优先于输入侧 fromInput 兜底', () => {
        const [item] = itemVNodes([
            {
                toolUseId: 'tu-3b',
                name: 'skill',
                input: {action: 'read', domain: 'global', name: '旧名'},
                status: 'success',
                resultContent: 'ok',
                skillRef: {domain: 'project', projectId: 'p1', name: 'demo'},
            },
        ]);
        expect(item.props['data-action']).toBe('open-skill');
        expect(item.props['data-domain']).toBe('project');
        expect(item.props['data-project-id']).toBe('p1');
        expect(item.props['data-name']).toBe('demo');
    });

    it('T-TGO3c: 无 skillRef 时回落输入侧 fromInput', () => {
        const [item] = itemVNodes([
            {
                toolUseId: 'tu-3c',
                name: 'skill',
                input: {action: 'read', domain: 'global', name: '旧名'},
                status: 'success',
                resultContent: 'ok',
            },
        ]);
        expect(item.props['data-action']).toBe('open-skill');
        expect(item.props['data-domain']).toBe('global');
        expect(item.props['data-name']).toBe('旧名');
    });

    it('T-TGO4: content 空串/纯空白 + summary 有信息 → 仍走兜底可点（CR-1 联动）', () => {
        const [empty] = itemVNodes([
            {toolUseId: 'tu-4', name: 'fs', input: {action: 'ls', path: '/tmp'}, resultContent: '', summary: '0 entries'},
        ]);
        expect(empty.props['data-action']).toBe('open-tool-result');
        const [blank] = itemVNodes([
            {toolUseId: 'tu-5', name: 'glob', input: {pattern: '**/*.md'}, resultContent: '   ', summary: '0 paths'},
        ]);
        expect(blank.props['data-action']).toBe('open-tool-result');
    });

    it('T-TGO5: pending 卡（无 content 无 summary）→ 不可点（data-action 缺省）', () => {
        const [item] = itemVNodes([
            {toolUseId: 'tu-6', name: 'fs', input: {action: 'ls', path: '/tmp'}},
        ]);
        expect(item.props['data-action']).toBeUndefined();
    });
});
