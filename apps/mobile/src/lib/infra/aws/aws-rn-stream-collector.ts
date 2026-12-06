/**
 * RN 兼容响应体收集：统一将 Blob / Readable / mixin stream 转为 Uint8Array。
 *
 * @module lib/infra/aws/aws-rn-stream-collector
 */
import {streamCollector as fetchStreamCollector} from '@smithy/fetch-http-handler';
import {fromBase64, sdkStreamMixin} from '@smithy/core/serde';

/** RN 上 body 可能是 Node 风格可读流（有 on/read、没有 getReader）。 */
type NodeReadable = {
    on(event: string, listener: (...args: never[]) => unknown): unknown;
    off?: (event: string, listener: (...args: never[]) => unknown) => unknown;
    removeListener?: (event: string, listener: (...args: never[]) => unknown) => unknown;
    read(): unknown;
    resume?(): void;
};

type BodyShape = {
    transformToByteArray?: () => Promise<Uint8Array>;
    arrayBuffer?: () => Promise<ArrayBuffer>;
    getReader?: unknown;
    read?: unknown;
    on?: unknown;
    constructor?: {name?: string};
};

export const AwsRnStreamCollector = {
    isNodeReadable(stream: unknown): stream is NodeReadable {
        const source = stream as BodyShape | null;
        return source != null && typeof source === 'object' && typeof source.on === 'function' && typeof source.read === 'function' && typeof source.getReader !== 'function';
    },

    collectNodeReadable(stream: NodeReadable): Promise<Uint8Array> {
        return new Promise((resolve, reject) => {
            const chunks: Uint8Array[] = [];
            const onData = (chunk: unknown) => {
                chunks.push(chunk instanceof Uint8Array ? chunk : new Uint8Array(Buffer.from(chunk as string)));
            };
            const cleanup = () => {
                stream.off?.('data', onData);
                stream.off?.('end', onEnd);
                stream.off?.('error', onError);
                stream.removeListener?.('data', onData);
                stream.removeListener?.('end', onEnd);
                stream.removeListener?.('error', onError);
            };
            const onEnd = () => {
                cleanup();
                const out = new Uint8Array(chunks.reduce((sum, part) => sum + part.byteLength, 0));
                let offset = 0;
                for (const part of chunks) {
                    out.set(part, offset);
                    offset += part.byteLength;
                }
                resolve(out);
            };
            const onError = (error: Error) => {
                cleanup();
                reject(error);
            };
            stream.on('data', onData);
            stream.on('end', onEnd);
            stream.on('error', onError);
            stream.resume?.();
        });
    },

    async collectBlobBytes(blob: Blob): Promise<Uint8Array> {
        if (typeof FileReader !== 'function') {
            return new Uint8Array(await blob.arrayBuffer());
        }
        const base64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => {
                if (reader.readyState !== 2) {
                    reject(new Error('FileReader aborted too early'));
                    return;
                }
                const result = String(reader.result ?? '');
                const commaIndex = result.indexOf(',');
                resolve(commaIndex > -1 ? result.substring(commaIndex + 1) : '');
            };
            reader.onabort = () => reject(new Error('Read aborted'));
            reader.onerror = () => reject(reader.error ?? new Error('FileReader failed'));
            reader.readAsDataURL(blob);
        });
        return new Uint8Array(fromBase64(base64));
    },

    /** 将 fetch / Smithy 响应体规范为 Uint8Array。 */
    async collectResponseBytes(body: unknown): Promise<Uint8Array> {
        if (body == null) {
            return new Uint8Array();
        }
        if (body instanceof Uint8Array) {
            return body;
        }
        const source = body as BodyShape;
        if (typeof source.transformToByteArray === 'function') {
            return new Uint8Array(await source.transformToByteArray());
        }
        if (typeof Blob === 'function' && (body instanceof Blob || source.constructor?.name === 'Blob')) {
            return AwsRnStreamCollector.collectBlobBytes(body as Blob);
        }
        if (AwsRnStreamCollector.isNodeReadable(body)) {
            return AwsRnStreamCollector.collectNodeReadable(body);
        }
        return fetchStreamCollector(body);
    },

    /** GetObject 等会再次 sdkStreamMixin(body)，须为 Blob / ReadableStream。 */
    toSdkResponseBody(bytes: Uint8Array) {
        if (bytes.byteLength === 0) {
            return sdkStreamMixin(new Blob([]));
        }
        const stream = new ReadableStream<Uint8Array>({
            start(controller) {
                controller.enqueue(bytes);
                controller.close();
            },
        });
        return sdkStreamMixin(stream);
    },
} as const;
