/**
 * 错误归一层：把任意抛出的值变成「可读文案」或「带上下文的 Error」。
 *
 * 三个函数同属一类职责——输入是 `unknown` 异常，输出是确定性文本/Error，
 * 绝不抛错，所以放同一个类别文件，不再各开单函数文件。
 *
 * @module api/common/errors/errors
 */

import {AppError} from "@/api/common/errors/app-error.js";
import {CORE_MESSAGE_KEYS, type CoreMessageDescriptor, type CoreMessageKey} from "@/api/common/i18n/keys.js";
import type {ErrorKey} from "@/api/common/errors/error-codes.js";
import type {MessageLike} from "@/api/common/i18n/index.js";
import {ErrorMessage, LocalizedMessage} from "@/api/common/i18n/index.js";

/** 文件树错误码 → 文案表用的短码。 */
const VFS_ERROR_TEXT_CODES: Partial<Record<ErrorKey, string>> = {
    VFS_NOT_FOUND: "NOT_FOUND",
    VFS_REPLACE_NOT_FOUND: "REPLACE_NOT_FOUND",
    VFS_DIRECTORY_NOT_EMPTY: "DIRECTORY_NOT_EMPTY",
    VFS_INVALID_PATH: "INVALID_PATH",
    VFS_INVALID_NAME: "INVALID_NAME",
    VFS_IS_DIRECTORY: "IS_DIRECTORY",
    VFS_ALREADY_EXISTS: "ALREADY_EXISTS",
    VFS_NOT_A_DIRECTORY: "NOT_A_DIRECTORY",
    VFS_PARENT_NOT_FOUND: "PARENT_NOT_FOUND",
    VFS_FORBIDDEN: "FORBIDDEN",
};

export const Errors = {
    /**
     * 取错误文案：`Error` 取其 `message`，其余（含 `null`、字符串、对象）一律
     * `String()` 化。
     *
     * @remarks 告警/失败原因文案的统一取法。此前散落多份逐字相同的私有副本
     *   （zlib-accelerator 的回落告警、legacy-pack-codec 的段解码失败摘要等），改动
     *   文案时容易漏改其中一份。口径固定为「Error 取 message，其余一律
     *   String 化」——告警链路要求绝不抛错，所以对任何输入都要有确定返回值。
     *
     * @param error 任意抛出的值
     * @returns 可直接拼进告警/失败原因的文本（不抛错、不返回空串）
     */
    text: (error: unknown): string => (error instanceof Error ? error.message : String(error)),

    /**
     * 把任意错误归一成 `Error`，并在前面拼上业务 fallback 文案。
     *
     * 跨端 YAML 导入导出都会用这个函数把 decode / 落库阶段的异常统一包装，
     * 这样调用方拿到的永远是带上下文提示的 Error，不用各自再判一次类型。
     *
     * fallback 传 descriptor 时走 i18n 通道（spec §5 G1.9）：产品为
     * `AppError("CONFIG_DECODE_INVALID_SCHEMA")`，fallback descriptor（reason 参数
     * 已混入，经 {@link Errors.text} 取原错误文本，不做字符串拼接）经 params.descriptor
     * 接管 messageKey/messageParams，detail 承载同一份翻译文本作 message——
     * `ErrorMessage.userOf` 与直接读 `message` 两条消费路径都保持旧 LocalizedYamlError 的
     * 文案；传 string 时保持旧的 `fallback：message` 拼接（apps 侧自有 fallback
     * 文案仍走这条通道）。
     */
    normalizeYaml: (error: unknown, fallback: string | CoreMessageDescriptor): Error => {
        if (typeof fallback !== "string") {
            const descriptor = {key: fallback.key, params: {...fallback.params, reason: Errors.text(error)}};
            return new AppError("CONFIG_DECODE_INVALID_SCHEMA", {descriptor, detail: LocalizedMessage.resolve(descriptor).text});
        }
        if (error instanceof Error) {
            return new Error(`${fallback}：${error.message}`);
        }
        return new Error(fallback);
    },

    /**
     * 文件树错误 → 给用户看的提示（文案键 + 参数），由宿主 translator 渲染。
     * 错误自带文案键的（如文件名不合规的具体原因）原样透出；其余按错误码查表，表里没有的给「操作失败：详情」。
     */
    vfsMessageForUser: (error: AppError): CoreMessageDescriptor => {
        if (error.messageKey != null && CORE_MESSAGE_KEYS.includes(error.messageKey)) {
            return error.messageParams != null ? {key: error.messageKey, params: error.messageParams} : {key: error.messageKey};
        }
        // detail 里带路径的，提示里把路径显示出来；没带的退到错误原文。
        const path = typeof error.details?.path === "string" ? error.details.path : error.message;
        switch (VFS_ERROR_TEXT_CODES[error.key]) {
            case "REPLACE_NOT_FOUND":
                return {key: "error.vfs.replace_not_found"};
            case "NOT_FOUND":
                return {key: "error.vfs.not_found"};
            case "ALREADY_EXISTS":
                // 重名是用户自己能纠正的错误，两端统一用这一条文案。
                return {key: "error.vfs.already_exists"};
            case "FORBIDDEN":
                return {key: "error.vfs.forbidden", params: {path}};
            case "INVALID_NAME":
                // 这里的 message 是条目名校验给出的原因（本身是一个文案键）；不是已知文案键的按操作失败显示。
                if (CORE_MESSAGE_KEYS.includes(error.message as CoreMessageKey)) {
                    return {key: error.message as CoreMessageKey};
                }
                return {key: "error.vfs.operation_failed", params: {detail: error.message}};
            default:
                return {key: "error.vfs.operation_failed", params: {detail: path}};
        }
    },
    /**
     * 错误 → 用户可见文案：descriptor 存在时交给宿主 translator 渲染，否则回落 fallback。
     *
     * `ErrorMessage.userOf` 自己沿 cause 链（带环检测）找 messageKey，两端曾各有一份逐字
     * 实现（desktop `format-ipc-error` / mobile `format-error`）；差异只在各自的
     * `coreT` 实例——catalog 装载与 locale 归宿主，core 不持 translator，故以参数注入。
     */
    visibleMessage: (error: unknown, fallback: string, translate: (message: MessageLike) => string): string => {
        const descriptor = ErrorMessage.userOf(error);
        return descriptor != null ? translate(descriptor) : fallback;
    },
} as const;
