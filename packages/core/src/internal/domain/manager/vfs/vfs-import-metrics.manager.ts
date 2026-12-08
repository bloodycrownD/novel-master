/**
 * 导入三段耗时打点（spec mobile-03 Step 0）：core 发解析段与每片写库段，
 * 读字节段由 mobile 的 DocumentIo 以同一 scope 发出。
 *
 * 口径服务 Step 16 真机验收「导入 200+ 文件 ZIP 的分片耗时 ≤ 100 ms」与
 * F.3 取舍（读字节段 > 100 ms 才改 readStream）；数据记入
 * `docs/Iterations/mobile-refactor-vfs-manager/measure.md`。
 *
 * 打点用 info 级：mobile 文件 sink 的 release 档 minLevel 是 info，debug 会在
 * 真机 release 包丢事件；耗时数值只供人读，测试只断言事件与字段存在（RULE
 * 明禁墙钟卡线）。
 *
 * @module domain/manager/vfs/vfs-import-metrics
 */

import {LogFactory} from "@/api/common/log/logger.js";

const log = LogFactory.create("vfs.import");

export const VfsImportMetrics = {
    /** 解析段：zip / 角色卡字节解析成功后各发一条；解析失败走错误通道，不发。 */
    parse(p: {readonly format: "zip" | "character-card"; readonly bytes: number; readonly entries: number; readonly ms: number}): void {
        log.info("parse", {format: p.format, bytes: p.bytes, entries: p.entries, ms: p.ms});
    },
    /** 每片写库段：分片循环每提交一片发一条；失败片不发（错误链已有 ImportFailure）。 */
    shard(p: {readonly index: number; readonly files: number; readonly ms: number; readonly fastPath: boolean}): void {
        log.info("shard write", {index: p.index, files: p.files, ms: p.ms, fastPath: p.fastPath});
    },
} as const;
