/**
 * Prompt IPC handlers — real prompt preview turns, chat token label, agent meta.
 */
import { AppError } from "@novel-master/core/common";
import { CoreServices } from "@novel-master/core/registry";
import { Result } from "@novel-master/core/common";
import type {
    IpcResult,
    PromptAgentMetaResponse,
    PromptChatTokenStatsResponse,
    PromptPreviewTurnDto,
    PromptScopeRequest,
    PromptTextCardDto,
    PromptToolGroupDto,
    PromptTurnCardDto,
} from "../../../../shared/ipc-types.js";
import { ChatPromptTokensService } from "../../services/chat-prompt-tokens.service.js";
import { DesktopRuntimeSingleton } from "../../runtime/desktop-runtime-singleton.js";
import { PromptPreviewService } from "../../services/prompt-preview.service.js";
import { coreT } from "../../../../shared/logic/core-i18n.js";
import { IpcResults } from "../ipc-result.js";
import { resolveModelLabel } from "./agent.js";

export const Prompt = {
    realPreview(req: PromptScopeRequest): Promise<IpcResult<PromptPreviewTurnDto[]>> {
        return IpcResults.from(async (): Promise<Result<PromptPreviewTurnDto[], AppError>> => {
            // R6：预览九步链单源在核心（一行壳转调 PromptService.previewRealTurns）。
            const preview = await PromptPreviewService.buildRealTurnsAdapter(req);
            if (!preview.ok) return Result.err(preview.error);
            return Result.ok(preview.value.map((turn) => ({
                id: turn.id,
                kind: turn.kind,
                // core 产出 MessageLike（G3.5）：main 翻译后写 string DTO（spec G4.3）
                summaryText: coreT(turn.summaryText),
                metaText: turn.metaText.map(coreT).join(" · "),
                // cards 是唯一正文载体：三类轮统一下发，body / items 已从 DTO 退役
                // （它们是同一份正文的两种粒度，各下发一次才需要按 kind 分叉压体积；
                // 详见 shared/ipc-types.ts 的体积策略注释）。
                cards: turn.cards.map((card) => {
                    if (card.type === "toolGroup") {
                        return ({
                            type: card.type,
                            id: card.id,
                            toolName: card.toolName,
                            inputJson: card.inputJson,
                            // 保结构截大 key 的预览在 main 侧算好下发（renderer 不引
                            // core 运行时——这条 import 会把 zod 等整图拖进沙箱 bundle）。
                            inputPreview: CoreServices.get("promptService").formatToolUsePreviewJson(card.inputJson),
                            result: card.result,
                            status: card.status,
                            parallel: card.parallel,
                        } satisfies PromptTurnCardDto);
                    }
                    if (card.type === "workplace") {
                        return ({
                            type: card.type,
                            id: card.id,
                            files: card.files,
                        } satisfies PromptTurnCardDto);
                    }
                    return ({
                        type: card.type,
                        id: card.id,
                        role: card.role,
                        body: card.body,
                    } satisfies PromptTurnCardDto);
                }),
            })));
        });
    },

    /**
   * chat token 占用读口 IPC。
   *
   * `data` 允许为 `null`（r3-dt-align 第 2 层的返回契约）：run 在途时读口跳过本轮
   * （整串级重活与发送链抢同一条 SQLite 连接），或中途被弃权，两种情况都回
   * `{ok:true, data:null}`。renderer 收到 null 必须**保留旧标签**——不清空、不显示
   * 占位（与 mobile 的空串哨兵同口径）。
   */
    chatTokenLabel(req: PromptScopeRequest): Promise<IpcResult<PromptChatTokenStatsResponse | null>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            // resilient 的已知失败（主路径 + fallback 双双失败）原样转码；弃权 → null（保留旧标签）。
            return ChatPromptTokensService.loadResilient(rt, req);
        });
    },

    agentMeta(req: PromptScopeRequest): Promise<IpcResult<PromptAgentMetaResponse>> {
        return IpcResults.from(async (): Promise<Result<PromptAgentMetaResponse, AppError>> => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const session = await rt.sessions.queryById(req.sessionId);
            if (!session.ok) return Result.err(session.error);
            if (session.value == null) return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${req.sessionId}`, kind: "session", id: req.sessionId }));
            const config = session.value.agentConfig;
            // 先取项目层定义，项目层没有再取全局定义（同核心 AgentRunShared.resolveDefinitionForProject）。
            const fromProject = await rt.agentService.getFromProject(req.projectId, config?.agentId ?? "");
            const fromGlobal = await rt.agentService.getFromGlobal(config?.agentId ?? "");
            let definition = null;
            if (fromProject.ok) {
                definition = fromProject.value;
            } else if (fromGlobal.ok) {
                definition = fromGlobal.value;
            }
            if (config != null && definition != null) {
                let modelLabel = coreT({ key: "ui.chat.no_model_selected" });
                const savedModelId = definition.model ?? config.modelId;
                if (savedModelId != null && savedModelId !== "") {
                    const label = await resolveModelLabel(rt, savedModelId);
                    if (!label.ok) return Result.err(label.error);
                    modelLabel = label.value.label;
                }
                return Result.ok({ agentId: config.agentId, agentName: definition.name, modelLabel });
            }
                return Result.ok({ agentId: null, agentName: coreT({ key: "ui.session.agent_unconfigured" }), modelLabel: "—" });
        });
    },
} as const;

// core 侧加字段而 DTO 未跟时，下列导出 const 构造 {} 编译红（TS2741：差集键 missing）
type CoreGroupParityCheck = Record<
    Exclude<
        keyof import("@novel-master/core/model/prompt").PromptToolGroupCardData,
        keyof PromptToolGroupDto
    >,
    never
>;
type CoreTextParityCheck = Record<
    Exclude<
        keyof import("@novel-master/core/model/prompt").PromptTextCardData,
        keyof PromptTextCardDto
    >,
    never
>;
type CoreWorkplaceParityCheck = Record<
    Exclude<
        keyof import("@novel-master/core/model/prompt").PromptWorkplaceCardData,
        keyof import("../../../../shared/ipc-types.js").PromptWorkplaceDto
    >,
    never
>;
type CoreWorkplaceFileParityCheck = Record<
    Exclude<
        keyof import("@novel-master/core/model/prompt").PromptWorkplaceFileCardData,
        keyof import("../../../../shared/ipc-types.js").PromptWorkplaceFileDto
    >,
    never
>;

// nm-style: keep-public — 编译期 DTO/core 字段对齐断言（构造 {} 迫使差集键为 never）
export const CORE_GROUP_PARITY_CHECK: CoreGroupParityCheck = {};
// nm-style: keep-public — 编译期 DTO/core 字段对齐断言（构造 {} 迫使差集键为 never）
export const CORE_TEXT_PARITY_CHECK: CoreTextParityCheck = {};
// nm-style: keep-public — 编译期 DTO/core 字段对齐断言（构造 {} 迫使差集键为 never）
export const CORE_WORKPLACE_PARITY_CHECK: CoreWorkplaceParityCheck = {};
// nm-style: keep-public — 编译期 DTO/core 字段对齐断言（构造 {} 迫使差集键为 never）
export const CORE_WORKPLACE_FILE_PARITY_CHECK: CoreWorkplaceFileParityCheck = {};
