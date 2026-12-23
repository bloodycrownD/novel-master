/**
 * 压缩执行器本体：直调化的 hide-message + token cache 失效。
 *
 * agent-runner / 手动压缩直调本模块（hide-message + kkv 清理 + token cache
 * 失效收拢在一个入口），不经事件编排器。api 门面
 * `service/compaction-conditions/impl/run-compaction.service` 的 Compaction
 * namespace 与 CompactionRunService 端口签名不变（§8.2 B1-2 ②，desktop 每次
 * 现拼调端口零改动）；压缩运行时元组（sessionKkv + messages）在
 * {@link CompactionOps} 类内经取值属性取（对象装配拍板②），deps 类型真源同迁本文件
 * （§8.2 B 组总纲 ①，manager 不引 api/service 的端口类型）。
 *
 * 行为口径：
 * 1. 按 `hideStartDepth` 构造 open-ended depth slice，调用 hide-message；
 * 2. 失效该会话的 prompt token 进程内缓存（可见 prompt 变了，API 占用必须丢）；
 * 3. `trigger: "manual"` 时额外清 `file_cache` 域。
 *
 * **自动压缩（`trigger` 缺省 / `"auto"`）不清该域**：file_cache 按内容寻址、
 * 与消息可见性正交；更重要的是自动压缩发生在 agent 回合**中段**，回合快照
 * 语义要求前缀回合内冻结（`loadOrFillFileCache` 命中无条件返回），中途清缓存
 * 反而破坏该不变量。
 *
 * **手动压缩（`trigger: "manual"`）清该域**：手动压缩是用户主动的重整意图，
 * 语义等价于「手动调整工作区规则后的完整刷新」——清域后下一次拼提示词（发送
 * 或预览）时 workplace 块按当前工作区重评估（新文件进清单、正文重读）。
 * 清域**失败只吞错 + `console.warn`**（不上抛）：`file_cache` 是纯加速层，
 * 清不掉最多让下一次组装多读一次 VFS，不能把「压缩成功」翻成「压缩失败」。
 * 用户主动的「重置」语义（置位 setMessageFloorAtMessage、导入缓存对齐）仍清
 * 该域，不受影响。
 *
 * @module domain/manager/compaction-conditions/run-compaction
 */

import { DepthSliceParser, type DepthSlice } from "@/internal/domain/component/depth/depth-slice.parser.js";
import { HideMessageRange } from "@/internal/domain/manager/depth/resolve-hide-message-range.manager.js";
import { DEFAULT_HIDE_START_DEPTH } from "@/api/model/compaction-conditions/compaction-conditions.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { LongTaskHooks } from "@/api/common/cancel/abort-scope.js";
import { SESSION_KKV_DOMAIN_FILE_CACHE } from "@/api/model/session-kkv/session-kkv-domains.js";
import { SessionApiPromptTokenEntry } from "@/internal/domain/repository/tokenizer/impl/session-api-prompt-token-store.repository.js";
import type { ChatMessageData } from "@/api/model/message/message.js";
import type { SessionKkvService } from "@/api/model/session-kkv/session-kkv.js";
import type { Result } from "@/api/common/errors/result.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { MessageQuery } from "@/internal/domain/repository/message/port/message.port.js";
import { LogFactory } from "@/api/common/log/log-factory.js";

const log = LogFactory.create("compaction.run");

/** 压缩触发来源：手动（用户点「压缩上下文」）vs 自动（agent 回合中段条件压缩）。 */
export type CompactionTrigger = "manual" | "auto";

/**
 * 压缩消费的消息读删窄切片（条件查询、区间隐藏；签名照抄
 * manager/message/message.manager）。
 */
export interface RunCompactionMessages {
    queryByParams(params: MessageQuery, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>>;
    updateHiddenRange(sessionId: string, fromSeq: number, toSeq: number, hidden: boolean): Promise<Result<number, AppError>>;
}

/** runCompaction 的运行时依赖（两参兼容面的形参类型；CompactionOps 类内已改行间取，本类型随兼容面保留）。 */
export interface RunCompactionDeps {
    readonly sessionKkv: SessionKkvService;
    readonly messages: RunCompactionMessages;
}

/** runCompaction 的调用参数。 */
export interface RunCompactionParams {
    readonly sessionId: string;
    /** hide-message 起始深度（tail 0 = newest），缺省按 {@link DEFAULT_HIDE_START_DEPTH}。 */
    readonly hideStartDepth?: number;
    /**
   * 压缩触发来源，缺省按 `"auto"`（既有调用零改动）。
   *
   * `"manual"`：成功路径额外清 `file_cache`（workplace 完整刷新，吞错 warn）；
   * `"auto"`：该域保留（回合内前缀冻结，见模块头注释）。
   */
    readonly trigger?: CompactionTrigger;
    /**
   * 长任务注入钩子（可选）：入口与 hide 前各一个同步检查点，并穿透到压缩
   * 路径最大的一次读（`queryByParams` 的分片边界）。
   *
   * `hide → token cache 失效 → KKV 清理` 是不可中断尾段：中途取消会留下
   * 「消息已隐藏、缓存未清」的半应用态，因此 hide 开始后不再看 checkpoint。
   */
    readonly hooks?: LongTaskHooks;
}

/**
 * 压缩执行结果。
 *
 * `{ ok: false }` 分不出「取消」与「真失败」，中断单独收
 * `{ ok: false, cancelled: true }`（IPC 边界据此转 `IPC_ABORTED`）。
 */
export interface RunCompactionResult {
    readonly ok: boolean;
    readonly cancelled?: true;
}

/** 检查点命中 → 压缩取消形态；未命中返回 null。 */
function cancelledResult(hooks?: LongTaskHooks): RunCompactionResult | null {
    return hooks?.checkpoint?.() == null ? null : { ok: false, cancelled: true };
}

/**
 * 压缩执行 ops（原 createCompactionOps 闭包工厂补成类，对象装配红线「不许工厂函数
 * 造对象」）：sessionKkv / messages 经取值属性取（内部行 sessionKkv、行 messages——
 * 行实例一代一套，与原「deps 绑死闭包」的绑定语义一致）；持有者 DefaultAgentRunner
 * 与手动压缩编排各自现造本类（无状态，行为不变）。
 */
export class CompactionOps {
    private get sessionKkv() { return CoreContainer.get("sessionKkv"); }

    /** 压缩消费的消息读删窄切片：messages 行的运行时段读口（MessageRuntimeService 结构满足本切片）。 */
    private get messages(): RunCompactionMessages { return CoreContainer.get("messageRuntimeService"); }

    /**
   * 执行一次压缩：hide-message → 失效 prompt token cache →（仅 `trigger:"manual"`）
   * 清 `file_cache` 域（见模块头注释）。
   *
   * hide-message 抛异常时返回 `{ ok: false }`，不向上传播——与旧编排器
   * `emit()` 在 result.ok 为 false 时跳过 kkv 清理的语义一致（异常路径下不清缓存）。
   * 该早 return 结构天然保证「manual 场景 hide 失败 → file_cache 不清」。
   */
    async run(params: RunCompactionParams): Promise<RunCompactionResult> {
        // 入口检查点：压缩还没动任何状态，取消零代价。未注入 hooks 时恒不可达。
        const entryCancelled = cancelledResult(params.hooks);
        if (entryCancelled != null) {
            return entryCancelled;
        }

        const startDepth = params.hideStartDepth ?? DEFAULT_HIDE_START_DEPTH;
        const slice: DepthSlice = { startDepth };

        try {
            const listed = await this.messages.queryByParams({ sessionId: params.sessionId });
            if (listed.kind === "failed") {
                return { ok: false };
            }
            if (listed.kind !== "completed") {
                return { ok: false, cancelled: true };
            }
            const stubAll = listed.value.map((message) => ({ id: message.id, sessionId: message.sessionId, seq: message.seq, role: message.role, content: { blocks: [] }, provider: null, raw: null, createdAtMs: message.createdAtMs, hidden: message.hidden }));
            const visible = stubAll.filter((m) => !m.hidden);
            const ids = DepthSliceParser.messageIds(visible, slice);
            // 错误通道迁移四期：切片失败不再借 throw 走下方 catch，直接按本函数
            // 既有失败形态返回（行为与原「抛出即被相邻 catch 吞成 ok:false」逐位等价）。
            if (!ids.ok) {
                return { ok: false };
            }
            if (ids.value.length > 0) {
                const idSet = new Set(ids.value);
                const minSeq = Math.min(...visible.filter((m) => idSet.has(m.id)).map((m) => m.seq));
                // hooks 必须穿透到这次读：它是压缩路径最大的一次读，不传则整段对取消盲。
                const fullRowsOutcome = await this.messages.queryByParams({ sessionId: params.sessionId, fromSeq: minSeq }, params.hooks);
                if (fullRowsOutcome.kind === "failed") {
                    return { ok: false };
                }
                if (fullRowsOutcome.kind !== "completed") {
                    return { ok: false, cancelled: true };
                }
                const fullRows = fullRowsOutcome.value;
                const fullById = new Map(fullRows.map((m) => [m.id, m]));
                const mergedVisible = visible.map((m) => fullById.get(m.id) ?? m);
                const range = HideMessageRange.resolve(mergedVisible, slice, ids.value);
                if (range != null) {
                    // hide 前最后一个检查点：从这里开始进入不可中断尾段（hide → token cache
                    // 失效 → KKV 清理），中途抛错会留下半应用态。
                    const hideCancelled = cancelledResult(params.hooks);
                    if (hideCancelled != null) {
                        return hideCancelled;
                    }
                    // 失败口径保持原样：只吞 throw（下方 catch → { ok:false }），Result.err 不翻转压缩结果。
                    await this.messages.updateHiddenRange(params.sessionId, range.fromSeq, range.toSeq, true);
                }
            }
        } catch {
            return { ok: false };
        }

        // 压缩后可见 prompt 变了：API 占用双删（进程内热层 + session KKV 行）。
        // 落库值若残留，重启后会按 api 口径参与阈值判定（跳掉 heuristic 安全
        // 系数），陈旧值会放大误判，所以这里必须连 KKV 行一起清。
        // file_cache 自动压缩不清、仅 manual 清——见模块头注释。
        await SessionApiPromptTokenEntry.invalidate(this.sessionKkv, params.sessionId);

        // 手动压缩：清 workplace 文件缓存，让下一次拼提示词时按当前工作区完整刷新
        // （新文件进清单、正文重读）。失败只吞错 + warn——file_cache 是纯加速层，
        // 清不掉最多多读一次 VFS，不能把「压缩成功」翻成「压缩失败」。
        if ((params.trigger ?? "auto") === "manual") {
            try {
                const cleared = await this.sessionKkv.clearDomain(params.sessionId, SESSION_KKV_DOMAIN_FILE_CACHE);
                if (!cleared.ok) {
                    log.warn(`手动压缩后 best-effort 清空 file_cache 失败（session=${params.sessionId}）`, { error: cleared.error });
                }
            } catch (error) {
                log.warn(`手动压缩后 best-effort 清空 file_cache 失败（session=${params.sessionId}）`, { error });
            }
        }

        return { ok: true };
    }
}
