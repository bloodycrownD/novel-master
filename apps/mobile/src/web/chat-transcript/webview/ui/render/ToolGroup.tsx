/**
 * 工具调用组：可折叠 header + 卡片列表。
 */
import type {ToolCallRow} from '../../runtime/state/state';
import type {TranscriptLabels} from '../labels';
import {Labels} from '../labels';
import {ToolLogic, ToolSummary} from '../../runtime/render/tool-logic';
import {VfsToolPath} from '../../runtime/util/vfs-tool-path';
// skill 卡片跳转三元组解析的核心权威实现（core internal 零件，无 exports 子路径，
// web 源相对直指 dist 叶子；build-webview.mjs 的 WEBVIEW_CORE_ALLOWLIST 已增登该路径）。
import {SkillToolRefResolver} from '../../../../../../../../packages/core/dist/internal/domain/component/chat/skill-tool-ref-resolver.js';
import {CollapsibleSection} from './CollapsibleSection';

type ToolGroupProps = {
    tools: ToolCallRow[];
    groupKey: string;
    expanded: boolean;
    showDividerBelow?: boolean;
    groupTitle?: string;
    /** 文案（R6 波 4a：宿主下发/缺省兜底的 labels 对象；Ask 方 props 下传，不直读 state）。 */
    labels: TranscriptLabels;
};

export function ToolGroup({
    tools,
    groupKey,
    expanded,
    showDividerBelow,
    groupTitle,
    labels,
}: ToolGroupProps) {
    if (!tools || tools.length === 0) return null;
    return (
        <CollapsibleSection
            title={groupTitle || Labels.uiText(labels, 'ui.transcript.tool_group_title', {count: tools.length})}
            action="toggle-tool-group"
            dataKey="tool-group-key"
            dataValue={groupKey}
            expanded={expanded}
            sectionClass="tool-group-section"
            dividedClass={expanded && showDividerBelow ? ' tool-group-divided' : ''}
        >
            {tools.map((tool, i) => {
                const filePath = VfsToolPath.resolve(tool.name || '', tool.input || {});
                // Bug1 加固：write/edit 卡片点击跳不了时，这里是最可能的断点（input 字段名不标准）。
                // 当工具名属于「可打开文件」集合但 filePath 解析为 undefined 时，打 warn 打印 input 的 keys，
                // 方便真机复现时从 logcat 定位实际传的字段名（path / file_path / filename / ...）。
                // webview bundle 跑在 file:// 浏览器环境无 process.env，这里不加 dev 守卫——
                // warn 本身就是诊断手段，生产里只在异常路径触发，不会常规判刷。
                if (filePath == null && tool.name) {
                    // prettier-ignore
                    const normalized = tool.name.startsWith('vfs.') ? tool.name.slice(4) : tool.name;
                    if (
                        normalized === 'write' ||
                        normalized === 'edit' ||
                        normalized === 'read'
                    ) {
                        const inputKeys = tool.input ? Object.keys(tool.input) : [];
                        // web bundle 无 logger 依赖：卡片路径解析失败诊断只能走 console
                        // （src/web 不在 log 守卫扫描面，spec C31）。
                        // prettier-ignore
                        console.warn('[ToolGroup] write/edit/read card path unresolved', 'tool=', tool.name, 'inputKeys=', inputKeys, 'input=', tool.input);
                    }
                }
                // 子会话优先；其次 skill 三元组；最后回退到文件路径打开。
                const subagentSessionId = tool.subagentSessionId;
                const hasSubagent = subagentSessionId != null;
                // 优先用结果侧 tool.skillRef（skill 成功结果的 domain / name / projectId）；
                // 取不到时回落 tool_use 输入侧解析（SKILL_TOOL_NAME 门控 / REF_ACTIONS /
                // load·read 缺省域返回 undefined / write·edit 补默认 project）。
                // projectId 缺省时由宿主按会话上下文补齐（webview 无会话上下文）。
                const skillRef = tool.skillRef ?? SkillToolRefResolver.fromInput(tool.name || '', tool.input);
                const hasSkill = !hasSubagent && skillRef != null;
                // 结果阅读兜底：无专属跳转（文件/子会话/技能）而有可读结果时点击进
                // 阅读页——任何工具通用（fs/agent/website/…），点了至少有反应。
                // 可读结果判定/回落 summary 单源在 readableToolResult（与 rows-click 共用）。
                // prettier-ignore
                const hasResult = filePath == null && !hasSkill && ToolLogic.readableResult(tool) != null;
                // prettier-ignore
                const canOpen = filePath != null || hasSubagent || hasSkill || hasResult;
                const summary = ToolSummary.callSummary(tool);
                const statusClass = ToolLogic.statusClass(tool.status);
                const statusInner = ToolLogic.statusLabel(tool.status, labels.ui);
                // prettier-ignore
                // 点击种类（提示文案与跳转动作共用阶梯）：子会话 > 技能 > 结果阅读 > 工作区文件
                let openKind: string;
                if (hasSubagent) {
                    openKind = Labels.uiText(labels, 'ui.transcript.open_kind.subagent');
                } else if (hasSkill) {
                    openKind = Labels.uiText(labels, 'ui.transcript.open_kind.skill');
                } else if (hasResult) {
                    openKind = Labels.uiText(labels, 'ui.transcript.open_kind.result');
                } else {
                    openKind = Labels.uiText(labels, 'ui.transcript.open_kind.workspace');
                }
                // 跳转动作按同一优先级；全无则不写 data-action（卡片不可点）
                let openAction: string | undefined;
                if (hasSubagent) {
                    openAction = 'open-subagent-session';
                } else if (hasSkill) {
                    openAction = 'open-skill';
                } else if (filePath != null) {
                    openAction = 'open-tool-file';
                } else if (hasResult) {
                    openAction = 'open-tool-result';
                } else {
                    openAction = undefined;
                }
                const openHint = Labels.uiText(labels, 'ui.transcript.open_hint', {kind: openKind});
                return (
                    <div
                        key={i}
                        className={
                            'tool-group-item tool-card' + (canOpen ? ' tappable' : '')
                        }
                        data-action={openAction}
                        data-session-id={hasSubagent ? subagentSessionId : undefined}
                        data-domain={hasSkill ? skillRef!.domain : undefined}
                        data-project-id={
                            hasSkill ? skillRef!.projectId ?? undefined : undefined
                        }
                        data-name={hasSkill ? skillRef!.name : undefined}
                        data-path={
                            !hasSubagent && !hasSkill && filePath != null
                                ? filePath
                                : undefined
                        }
                        data-tool-use-id={hasResult ? tool.toolUseId : undefined}
                    >
                        <div className="tool-header">
                            <span className="tool-name">{tool.name || ''}</span>
                            <span className={'tool-status ' + statusClass}>
                                {statusInner}
                            </span>
                        </div>
                        {summary ? <div className="tool-summary">{summary}</div> : null}
                        {canOpen ? <div className="tool-open-hint">{openHint}</div> : null}
                    </div>
                );
            })}
        </CollapsibleSection>
    );
}
