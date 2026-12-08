/**
 * KkvService 的内存替身，偏好仓储类单测共用（chat-config-pref / ui-pref.repository）：
 * 未写值的 get 返回 KKV_NOT_FOUND，未命中的 delete 同样报错，与真库行为一致。
 */
import {AppError, Result} from '@novel-master/core/common';
import type {KkvService} from '@novel-master/core/service/kkv';

export function createMemoryKkv(): KkvService {
    const data = new Map<string, string>();
    const compound = (module: string, key: string) => `${module}\0${key}`;

    return {
        async listKeys(module: string) {
            const prefix = `${module}\0`;
            return [...data.keys()]
                .filter(k => k.startsWith(prefix))
                .map(k => k.slice(prefix.length));
        },
        async get(module: string, key: string) {
            const v = data.get(compound(module, key));
            if (v === undefined) {
                return Result.err(
                    new AppError('KKV_NOT_FOUND', {
                        detail: `KKV key not found: ${module}/${key}`,
                    }),
                );
            }
            return Result.ok(v);
        },
        async set(module: string, key: string, value: string) {
            data.set(compound(module, key), value);
        },
        async delete(module: string, key: string) {
            const k = compound(module, key);
            if (!data.has(k)) {
                return Result.err(
                    new AppError('KKV_NOT_FOUND', {
                        detail: `KKV key not found: ${module}/${key}`,
                    }),
                );
            }
            data.delete(k);
            return Result.ok(undefined);
        },
    };
}
