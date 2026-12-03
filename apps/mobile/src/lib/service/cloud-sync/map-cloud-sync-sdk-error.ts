/**
 * AWS SDK / Smithy 原始错误 → 用户可读 `CLOUD_SYNC_*` AppError。
 * 规则对齐 Desktop `mapStorageError`，并扩展 Smithy 错误名与反序列化兜底。
 *
 * @module lib/service/cloud-sync/map-cloud-sync-sdk-error
 */
import {AppError, AppErrorOps, ErrorGuards} from '@novel-master/core/errors';
import {coreT} from '@/i18n/core';

const AUTH_ERROR_NAMES = new Set(['CredentialsProviderError', 'InvalidAccessKeyId', 'SignatureDoesNotMatch']);

const BUCKET_ERROR_NAMES = new Set(['NoSuchBucket', 'NotFound']);

const PATH_STYLE_FORBIDDEN_NAMES = new Set(['SecondLevelDomainForbidden']);

export namespace CloudSyncSdkErrorMapper {
    function isPathStyleForbidden(name: string, lowerMessage: string): boolean {
        return PATH_STYLE_FORBIDDEN_NAMES.has(name) || lowerMessage.includes('virtual hosted style') || lowerMessage.includes('secondleveldomainforbidden');
    }

    /**
   * 将 AWS SDK / Smithy 抛出的未知错误映射为 `CLOUD_SYNC_*` AppError。
   * 已有 `CLOUD_SYNC_*` AppError（如 `CLOUD_SYNC_NOT_CONFIGURED`）原样透传；
   * DB_BACKUP 域的导入终态（REPLACE_INCOMPLETE / IMPORT_FAILED，库文件已换代或已回滚）
   * 同透传——details/文案对用户有意义，降级成 NETWORK 会把换代事实吞掉（error-matrix-final R2）。
   */
    export function map(error: unknown): AppError {
        if (AppErrorOps.is(error) && (ErrorGuards.domainOf(error.code) === 'CLOUD_SYNC' || error.key === 'DB_BACKUP_REPLACE_INCOMPLETE' || error.key === 'DB_BACKUP_IMPORT_FAILED')) {
            return error;
        }

        // cause 链最多回溯 5 层：已访问对象记进 Set 防环。
        const visited = new Set<unknown>([error]);
        let cause = (error as {cause?: unknown} | null)?.cause;
        for (let depth = 0; depth < 5 && cause != null && !visited.has(cause); depth++) {
            if (AppErrorOps.is(cause) && cause.key === 'CLOUD_SYNC_NOT_CONFIGURED') {
                return new AppError('CLOUD_SYNC_NOT_CONFIGURED', undefined, {cause: error});
            }
            visited.add(cause);
            cause = (cause as {cause?: unknown}).cause;
        }

        const name = typeof error === 'object' && error != null && 'name' in error ? String((error as {name: string}).name) : '';
        const message = error instanceof Error ? error.message : String(error);
        const lowerMessage = message.toLowerCase();
        const metadata = typeof error === 'object' && error != null && '$metadata' in error ? (error as {$metadata?: {httpStatusCode?: number}}).$metadata : undefined;
        const statusCode = metadata?.httpStatusCode;
        const httpStatusCode = typeof statusCode === 'number' ? statusCode : undefined;

        if (isPathStyleForbidden(name, lowerMessage)) {
            return new AppError('CLOUD_SYNC_NETWORK', {descriptor: {key: 'error.cloud_sync.path_style_forbidden'}, detail: coreT({key: 'error.cloud_sync.path_style_forbidden'})}, {cause: error});
        }

        // 判定放在 auth / bucket / connection 之前：这些原生异常里也可能带
        // 「配置不全」的措辞，但对用户而言根因就是配置。
        //
        // `buildS3StorageConfig` 在 secret 明文为空时抛的就是这条，历史上它会一路
        // 落到兜底分支被包成 `NETWORK / connection_failed_fallback`，
        // 把用户引到「去检查网络」这个完全无关的方向上。S-CS-04 修好令牌边界之后
        // 这类错误第一次真的进了 `catch`（原先它在 try 之外，是裸原始错误），
        // 所以必须在这里归一到 `NOT_CONFIGURED`。
        // 2026-12 起按 cause 链里的错误码判定，不再比对文案。

        if (
            !isPathStyleForbidden(name, lowerMessage) &&
            (AUTH_ERROR_NAMES.has(name) ||
                lowerMessage.includes('access denied') ||
                lowerMessage.includes('invalidaccesskeyid') ||
                lowerMessage.includes('signaturedoesnotmatch') ||
                lowerMessage.includes('403') ||
                httpStatusCode === 403)
        ) {
            return new AppError('CLOUD_SYNC_AUTH', {descriptor: {key: 'error.cloud_sync.auth_failed'}, detail: coreT({key: 'error.cloud_sync.auth_failed'})}, {cause: error});
        }

        if (BUCKET_ERROR_NAMES.has(name) || lowerMessage.includes('nosuchbucket') || lowerMessage.includes('404') || httpStatusCode === 404) {
            return new AppError('CLOUD_SYNC_NETWORK', {descriptor: {key: 'error.cloud_sync.bucket_unreachable'}, detail: coreT({key: 'error.cloud_sync.bucket_unreachable'})}, {cause: error});
        }

        if (lowerMessage.includes('network') || lowerMessage.includes('timeout') || lowerMessage.includes('econnrefused') || lowerMessage.includes('enotfound')) {
            return new AppError('CLOUD_SYNC_NETWORK', {descriptor: {key: 'error.cloud_sync.connection_failed'}, detail: coreT({key: 'error.cloud_sync.connection_failed'})}, {cause: error});
        }

        if (
            name === 'ReferenceError' ||
            name === 'TypeError' ||
            lowerMessage.includes('domparser') ||
            lowerMessage.includes('deserialization') ||
            lowerMessage.includes('referenceerror') ||
            lowerMessage.includes('undefined is not a function')
        ) {
            return new AppError('CLOUD_SYNC_NETWORK', {descriptor: {key: 'error.cloud_sync.connection_failed_fallback'}, detail: coreT({key: 'error.cloud_sync.connection_failed_fallback'})}, {cause: error});
        }

        return new AppError('CLOUD_SYNC_NETWORK', {descriptor: {key: 'error.cloud_sync.connection_failed_fallback'}, detail: coreT({key: 'error.cloud_sync.connection_failed_fallback'})}, {cause: error});
    }
}
