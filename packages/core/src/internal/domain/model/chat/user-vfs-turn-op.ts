/**
 * 用户 VFS 用例的数据契约（execute 即时执行合成 tool 的磁盘写链路）。
 *
 * 自 api/service/chat/port/user-vfs-turn.port 迁入 model 层（core-api-internal 阶段二）：chat 与
 * vfs 两域共用这组类型，落 model 后双方都只向下引 model，不再跨域互引。
 * api 面经 chat port/user-vfs-turn.port `export type` 转出，既有导入路径不变。
 *
 * @module domain/model/chat/user-vfs-turn-op
 */

/** 单次 VFS 操作中的 tool 调用规格（含 flush 配对用 id）。 */
export interface UserVfsTurnToolSpec {
    readonly id: string;
    readonly name: string;
    readonly input: unknown;
}

/** `executeOp` 入参：action XML 真源 + 待执行的 tool 列表。 */
export interface UserVfsTurnOp {
    readonly actionXml: string;
    readonly tools: readonly UserVfsTurnToolSpec[];
}

/** 批量移动执行成功后的计数：移成功几条、跳过几条（目标里已有同名条目或源不存在）、移成功的原路径。 */
export interface UserVfsTurnBatchMoveSummary {
    readonly moved: number;
    readonly skipped: number;
    readonly movedPaths: readonly string[];
}

/** `executeOp` 执行结果。 */
export type UserVfsTurnExecuteResult =
    | { readonly ok: true; readonly batchMove?: UserVfsTurnBatchMoveSummary }
    | {
            readonly ok: false;
            readonly error: unknown;
            readonly partialFailure?: true;
        };
