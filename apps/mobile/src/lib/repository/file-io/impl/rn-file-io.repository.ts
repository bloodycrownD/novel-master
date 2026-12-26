/**
 * RN 文件 URI / 字节转换工具的单一实现（services/C-3 收编）。
 *
 * 之前 db-backup / vfs-zip / vfs-character-card / yaml-shared 各持有一份
 * 逐字相同（或同族）的副本，改一处漏三处；现在统一从这里导入。base64
 * 编解码已收进 core common 的 `Encoding`，本文件不再转出。
 */
import ReactNativeBlobUtil from 'react-native-blob-util';

import {AppError} from '@novel-master/core/common';
import type {FileIoPort} from '../port/file-io.port';

export class RnFileIo implements FileIoPort {
    /** blob-util on Android mishandles `file://` + encoded paths; use absolute fs path. */
    // nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
    localUriToFsPath(localUri: string): string {
        const withoutScheme = localUri.startsWith('file://') ? localUri.slice('file://'.length) : localUri;
        return decodeURIComponent(withoutScheme);
    }

    toFileUri(path: string): string {
        return path.startsWith('file://') ? path : `file://${path}`;
    }

    /** 字节块转 ascii 字符串（`writeStream(..., 'ascii')` 需要 string）。 */
    // nm-style: keep-public — 仓储契约（port）成员，消费方经接口调用，单点调用是分层的代价
    bytesToAsciiString(bytes: Uint8Array): string {
        const charChunk = 0x8000;
        let out = '';
        for (let i = 0; i < bytes.length; i += charChunk) {
            const slice = bytes.subarray(i, Math.min(i + charChunk, bytes.length));
            out += String.fromCharCode(...slice);
        }
        return out;
    }

    /**
   * 取 `react-native-blob-util` 的 fs 模块（services/A-1 收编）。
   *
   * WHY: RN native modules 在测试环境或不同 bundler 下可能以 CJS
   * 或 ESM 包裹形态出现，这里同时兼容两种形状，省得每个调用方都写一遍。
   */
    blobFs(): typeof ReactNativeBlobUtil.fs {
        const anyMod = ReactNativeBlobUtil as unknown as {fs?: typeof ReactNativeBlobUtil.fs; default?: {fs?: typeof ReactNativeBlobUtil.fs}};
        const fs = anyMod.fs ?? anyMod.default?.fs;
        if (fs == null) {
            // nm-throw: keep — 与 react-native-blob-util 的边界：包以 CJS/ESM 两种形态存在，native 模块未注入时 fs 槽位缺失（库无失败位，包装配意外而非不变量破坏，非「平台不受支持」故不用 INFRA_UNSUPPORTED_PLATFORM）；同步访问器签名无失败位，调用方 17 处 >10，不改签名
            throw new AppError('INFRA_UNEXPECTED_ERROR', {detail: 'react-native-blob-util.fs unavailable'});
        }
        return fs;
    }
}
