import { useEffect, useState } from "react";
import { ChatPresentationService } from "@shared/logic/chat";
import { coreT } from "@shared/logic/core-i18n";
import type { SkillToolRef } from "@shared/ipc-types";
import type { ToolCallView } from "./message-blocks";
import { dispatchOpenSettingsView } from "@/features/skills/skill-ui";
import { ipcMessagesSkillToolRefs, ipcMessagesToolCardPath } from "@/ipc/client";
import {
    dispatchOpenToolResultView,
    toolResultViewFor,
} from "./ToolResultViewer";

type ToolCallCardProps = {
    tool: ToolCallView;
    /** 为 true 时展示完整 JSON 入参而非摘要。 */
    showFullParams?: boolean;
    /** ToolCallGroupCard 内的行内卡片。 */
    groupItem?: boolean;
    /** 工具含 VFS 文件路径时可点击打开 Preview。 */
    onOpenFile?: (path: string) => void;
    /** task 工具携带子会话 id 时可点击跳转只读子会话面板。 */
    onOpenSubagentSession?: (sessionId: string) => void;
    /** 当前会话项目 id；skill 卡片 DTO 缺省 skillRef 时经端点 fromInput 兜底需补全三元组。 */
    projectId?: string;
};

function statusLabel(status: ToolCallView["status"]): string {
    switch (status) {
        case "success":
            return coreT({key: "ui.transcript.tool_status.success"});
        case "error":
            return coreT({key: "ui.transcript.tool_status.error"});
        case "pending":
            return coreT({key: "ui.transcript.tool_status.pending"});
        case "interrupted":
            return coreT({key: "ui.transcript.tool_status.interrupted"});
        default:
            return "";
    }
}

export function ToolCallCard({
    tool,
    showFullParams,
    groupItem = false,
    onOpenFile,
    onOpenSubagentSession,
    projectId,
}: ToolCallCardProps) {
    // VFS 文件路径经端点异步取；skill 跳转引用优先用 DTO 的 tool.skillRef
    // （核心 `ToolResultViews.from` 从结果算出），缺省才经端点由核心 ChatPartsService.fromInput 兜底。
    // 依赖只钉 toolUseId + projectId：消息不可变，同一 tool_use 块的 name/input
    // 恒定，列表重渲染不重复请求。
    const [filePath, setFilePath] = useState<string | null>(null);
    const [fallbackSkillRef, setFallbackSkillRef] = useState<SkillToolRef | undefined>(undefined);
    useEffect(() => {
        let cancelled = false;
        void ipcMessagesToolCardPath({ toolName: tool.name, input: tool.input }).then((r) => {
            if (!cancelled) {
                setFilePath(r.ok ? r.data : null);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [tool.toolUseId, tool.name, tool.input]);
    useEffect(() => {
        let cancelled = false;
        if (tool.skillRef == null) {
            void ipcMessagesSkillToolRefs({ tools: [{ name: tool.name, input: tool.input }], ...(projectId == null ? {} : { projectId }) }).then((r) => {
                if (!cancelled && r.ok) {
                    setFallbackSkillRef(r.data[0] ?? undefined);
                }
            });
        }
        return () => {
            cancelled = true;
        };
    }, [tool.skillRef, tool.toolUseId, tool.name, tool.input, projectId]);
    const skillRef = tool.skillRef ?? fallbackSkillRef;
    const subagentSessionId = tool.subagentSessionId;
    const canOpenFile = filePath != null && onOpenFile != null;
    const canOpenSubagent = subagentSessionId != null && onOpenSubagentSession != null;
    const canOpenSkill = skillRef != null;
    // 结果阅读兜底：正文在手即读（任何工具通用），摆在跳转门控最后一级——
    // 文件/子会话/技能的专属跳转优先，其余（fs/agent/website/…）点了至少
    // 有反应，进阅读页看工具返回全文。
    const resultView = toolResultViewFor(tool);
    const canOpen = canOpenFile || canOpenSubagent || canOpenSkill || resultView != null;
    // 工具卡摘要（原 toolCallSummary 内联）：失败取首行截断；否则 core 输入摘要；再退 resultContent 截断。
    const summary = (() => {
        if (tool.status === "error" && tool.summary) {
            // 失败摘要只取首行（搜索链聚合错误等多行诊断全文见工具详情），
            // 超长按与成功摘要同档截断，卡片不被整段报错撑开。
            const firstLine = tool.summary.split("\n")[0]?.trim() ?? "";
            return firstLine.length > 120 ? `${firstLine.slice(0, 117)}…` : firstLine;
        }
        const fromInput = ChatPresentationService.summarizeInput(tool.name, tool.input);
        if (fromInput) {
            return fromInput;
        }
        if (tool.resultContent) {
            const t = tool.resultContent.trim();
            return t.length > 120 ? `${t.slice(0, 117)}…` : t;
        }
        return "";
    })();
    const detail = showFullParams ? JSON.stringify(tool.input, null, 2) : summary;

    let openHint: string;
    if (canOpenSubagent) {
        openHint = coreT({key: "ui.transcript.open_hint", params: {kind: coreT({key: "ui.transcript.open_kind.subagent"})}});
    } else if (canOpenSkill) {
        openHint = coreT({key: "ui.transcript.open_hint", params: {kind: coreT({key: "ui.transcript.open_kind.skill"})}});
    } else if (resultView != null) {
        openHint = coreT({key: "ui.transcript.open_hint", params: {kind: coreT({key: "ui.transcript.open_kind.result"})}});
    } else {
        openHint = coreT({key: "ui.transcript.open_hint", params: {kind: coreT({key: "ui.transcript.open_kind.workspace"})}});
    }

    const handleClick = () => {
        // 文件路径优先（同一张卡理论上不会同时具备多种入口，仍以文件优先兜底）
        if (canOpenFile && filePath != null) {
            onOpenFile!(filePath);
            return;
        }
        if (canOpenSubagent && subagentSessionId != null) {
            onOpenSubagentSession!(subagentSessionId);
            return;
        }
        if (canOpenSkill && skillRef != null) {
            // 跳设置技能详情页（App 监听事件开设置页 + 导航栈 push skillDetail）
            dispatchOpenSettingsView({ view: "skillDetail", skillRef });
            return;
        }
        if (resultView != null) {
            dispatchOpenToolResultView(resultView);
        }
    };

    let ariaLabel: string;
    if (canOpenFile) {
        ariaLabel = coreT({key: "ui.chat.open_file_aria", params: {path: filePath}});
    } else if (canOpenSubagent) {
        ariaLabel = coreT({key: "ui.chat.view_subagent_aria", params: {id: subagentSessionId}});
    } else if (canOpenSkill) {
        ariaLabel = coreT({key: "ui.chat.view_skill_aria", params: {name: skillRef?.name}});
    } else if (resultView != null) {
        ariaLabel = coreT({key: "ui.chat.view_result_aria", params: {name: tool.name}});
    } else {
        ariaLabel = "";
    }

    const content = (
        <>
            <div className="tool-call-card__header">
                <span className="tool-call-card__name">{tool.name}</span>
                <span className={`tool-call-card__status tool-call-card__status--${tool.status}`}>
                    {statusLabel(tool.status)}
                </span>
            </div>
            {detail ? <p className="tool-call-card__summary">{detail}</p> : null}
            {canOpen ? <p className="tool-call-card__open-hint">{openHint}</p> : null}
        </>
    );

    const className = [
        "tool-call-card",
        `tool-call-card--${tool.status}`,
        groupItem ? "tool-call-card--group-item" : "",
        canOpen ? "tool-call-card--clickable" : "",
    ]
        .filter(Boolean)
        .join(" ");

    if (canOpen) {
        return (
            <button
                type="button"
                className={className}
                data-tool-use-id={tool.toolUseId}
                aria-label={ariaLabel}
                onClick={handleClick}
            >
                {content}
            </button>
        );
    }

    return (
        <div className={className} data-tool-use-id={tool.toolUseId}>
            {content}
        </div>
    );
}
