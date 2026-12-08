/** Browser shim for core dist modules that import node:crypto (randomUUID). */
export const randomUUID = (): string => {
    if (typeof globalThis.crypto?.randomUUID === "function") {
        return globalThis.crypto.randomUUID();
    }
    // nm-throw: keep — 与宿主运行时的真边界：shim 替代 core dist 的 node:crypto.randomUUID，宿主连 Web Crypto 都没提供时无 API 可代理、没有可走的回退，唯一通道是 throw；依赖它的是 core dist 模块经此 shim 的 randomUUID 调用方
    throw new Error("crypto.randomUUID is unavailable in this environment");
};
