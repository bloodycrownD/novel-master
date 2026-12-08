import type { MessageLike } from "@/internal/common/i18n.js";

/** One collapsible preview card in CLI / mobile real-prompt UI. */
export interface PromptPreviewSegment {
    readonly id: string;
    readonly role: string;
    readonly title: string;
    readonly body: string;
}

/** 工具组卡状态：`ok` 成功 / `error` 失败（显式 `ok:false` 或 legacy `Error:` 前缀）/ `lost` 悬挂未回结果。 */
export type PromptToolGroupStatus = "ok" | "error" | "lost";

/** 工具组卡的结果格数据；`null` 表示悬挂 use（丢失占位，槽位保留）。 */
export interface PromptToolGroupResultData {
    readonly toolUseId: string;
    /** `ToolResultBlock.resolveOk` 产出（显式 `ok` 优先，legacy 回落 `Error:` 前缀）。 */
    readonly ok: boolean;
    /**
   * 结果正文 —— **cards 为显示层口径（已剥行号），items/body 为 wire parity 口径（保留行号）**。
   *
   * @remarks 剥的是 read / skill load 的 `padStart(6," ")` 右对齐行号（判据
   * `TOOL_RESULT_LINE_PREFIX`，经 `Text.stripLinePrefix` 逐行至多剥一次）；wire 侧
   * 同源正文在 `PromptPreviewTurn.items` / `.body` 里原样保留。
   */
    readonly body: string;
}

/** 工具调用组卡：一次 `tool_use` 一张，跨消息按 `toolUseId` 与 `tool_result` 配对。 */
export interface PromptToolGroupCardData {
    readonly type: "toolGroup";
    readonly id: string;
    readonly toolName: string;
    /** `JSON.stringify(input, null, 2)`；`input` 为 `{}` 时退化为 `[tool_use name=… id=…]` 单行（与 CLI 形态一致）。 */
    readonly inputJson: string;
    readonly result: PromptToolGroupResultData | null;
    readonly status: PromptToolGroupStatus;
    /** 同一消息内多个 `tool_use`（并行调用徽标）。 */
    readonly parallel: boolean;
}

/** 文本 / thinking 卡：正文即「发给模型（或预览开关打开时的思考块）」的形态。 */
export interface PromptTextCardData {
    readonly type: "text" | "thinking";
    /** 独立命名空间 `card-${message.id}-${blockIndex}`（合成段轮卡用段 id）；仅要求轮内唯一。 */
    readonly id: string;
    /** 展示标签用（详情标题源）：user / assistant / 合成段名（system、skills、workplace…）。 */
    readonly role: string;
    /**
   * 卡片正文 —— **cards 为显示层口径**，与 items/body 的 wire parity 口径可能不同。
   *
   * @remarks 唯一的差异面：user 轮附件 action 块 `"content"` 值内的**转义行号已剥**
   * （见 {@link stripAttachmentContentLinePrefix}）。对话正文 / assistant 正文 /
   * thinking 正文**一律一字不动**（不剥行号，避免误伤用户与模型的正文）。
   */
    readonly body: string;
}

/**
 * nm-style: keep-public — desktop IPC handler 经 inline `import("@novel-master/core/prompt")` 类型消费；find-fake-exports 不统计 ImportTypeNode。
 * workplace 单文件格：块内正文（**cards 已剥行号**）+ 展示档（快照条目原值）。
 */
export interface PromptWorkplaceFileCardData {
    /** VFS 逻辑路径（规则快照条目原值）。 */
    readonly path: string;
    /**
   * 块内正文 —— **cards 为显示层口径（已剥行号），items/body 为 wire parity 口径（保留行号）**。
   *
   * @remarks 判据 `WORKPLACE_LINE_PREFIX`（`^\d+\|`，零前导空格），经 `Text.stripLinePrefix`
   * 逐行至多剥一次。header 档为 front-matter 行，兜底两行
   * （`（无 Front Matter）` / `（空 Front Matter）`）同形，一并剥前缀。
   * wire 侧的带行号原文在 `ctx.workplaceFiles` 与 `PromptPreviewTurn.body` 里原样保留。
   */
    readonly body: string;
    /** 展示档：full（行号全文）/ filename（单行文件名）/ header（front-matter）。 */
    readonly display: "full" | "header" | "filename";
}

/**
 * workplace 组卡：常驻工作区段拆成的文件级二级卡（数据源是 ctx 的
 * `workplaceFiles`——`assembleWorkplaceDisplay` 从 session kkv 规则快照
 * 源头顺产，不从展示串反解）。
 * 组头收起（workplace · N 文件），展开后逐文件一张小卡（路径+展示档），
 * 点文件卡看该文件块内正文全屏（用户拍板的三级结构）。
 */
export interface PromptWorkplaceCardData {
    readonly type: "workplace";
    /** 段 id（`prompt-workplace`）。 */
    readonly id: string;
    readonly files: readonly PromptWorkplaceFileCardData[];
}

/** 轮内有序卡片流。 */
export type PromptTurnCardData = PromptTextCardData | PromptToolGroupCardData | PromptWorkplaceCardData;

/**
 * 一轮提示词：合成段各占一轮，真用户输入开新轮，其余消息段归入当前 assistant 轮。
 *
 * - 合成段轮（system / skills 索引 / workplace 双段 / persist-* / dynamic-*）：
 *   **kind 用该段的真实消息 role**（system 段=system、skills/workplace=user、
 *   workplace·done=assistant、persist 按块自身 role）——不设 template 特殊分类
 *   （用户拍板：轮卡徽标统一 user/assistant/system 消息标记，不特殊区分
 *   workplace/persist），每轮一段；
 * - `user` 轮：一条真用户输入消息的全部段（至少一段，无空轮）；
 * - `assistant` 轮：紧跟其后的 assistant 文本 / thinking / tool_call / tool 段，正文在 `body` 一份字符串里。
 *
 * `items` / `summary` / `body` 是 CLI parity 冻结面（**段集合、段序、正文一字不动**）；
 * `cards` / `summaryText` / `metaText` 是渲染层旁路：由 `ctx.messages` 的 content blocks
 * 重建出结构化卡片流（工具调用一对一组卡），承载新 UI 的就地展开与全屏。
 */
export interface PromptPreviewTurn {
    readonly id: string;
    readonly kind: "system" | "user" | "assistant";
    /** CLI parity 冻结面：合成段各占一轮，段 body **一字不动**（**保留行号**）。 */
    readonly items: PromptPreviewSegment[];
    readonly summary: string;
    /** CLI parity 冻结面：`items` 段正文拼接，**保留行号**（wire 口径）。 */
    readonly body: string;
    /**
   * 有序卡片流（就地展开与全屏的渲染源），顺序=消息块序重建的因果序，与 `items` 段序无关。
   *
   * @remarks **显示层口径：workplace / tool result / user 附件的行号已剥**；
   * 与 `items` / `.body` 的 wire parity 口径刻意不同（见模块头「行号口径」段）。
   */
    readonly cards: ReadonlyArray<PromptTurnCardData>;
    /** 真摘要：单行语义（>70 字截断，三类轮统一；原文 string 或 descriptor）。 */
    readonly summaryText: MessageLike;
    /** 计数行各段（字数 / 工具调用次数 / 失败丢失计数 / 附件计数），消费方翻译后以 ` · ` join。 */
    readonly metaText: readonly MessageLike[];
}
