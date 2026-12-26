import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  collectNamedExports  } from "./helpers/export-snapshot.js";

// layer-exports（2026-12-08）：exports 收成 9 键（. / common / 两 catalog 深键 /
// service/* / model/* / model/chat/presentation/* / driver/*），按域桶撤销。本测试对每个
// 具体子路径逐个快照锁面——键越拆越细、锁得越细，扩列是加强不是放松（plan §7）。
// di 登记表（2026-12-12）：./registry 子路径随行表落位加入，取代 ./factory——原 factory
// 条目（桶 19 符号快照）随 api/factory 目录删除一并退役，装配面快照由 public-registry-allowlist.json 承担。
// 通配键按「每个能解析的具体子路径」展开；presentation 是文件粒度专用键（3 桶，rollback-confirm
// 撤键）；多段 model 域由 ./model/* 跨段捕获（stored-config-validity 已随 §4-33 归位撤出出口）。
const SUBPATHS = [
    "registry",
    "common",
    "common/i18n/catalog/chat",
    "common/i18n/catalog/settings",
    // —— service 层（20 域）——
    "service/agent",
    "service/chat",
    "service/compaction-conditions",
    "service/kkv",
    "service/message",
    "service/mcp",
    "service/maintenance",
    "service/persistent-preferences",
    "service/persistent-state",
    "service/prompt",
    "service/provider",
    "service/website",
    "service/session-fs",
    "service/session-run-state",
    "service/skills",
    "service/smart-sort-rule",
    "service/tokenizer",
    "service/vfs",
    "service/cloud-sync",
    // —— model 层（19 域 + 多段 + presentation 3 桶）——
    "model/abort",
    "model/agent",
    "model/backup",
    "model/chat",
    "model/chat/presentation/attachment-chip",
    "model/chat/presentation/chip-keys",
    "model/chat/presentation/tool-summary",
    "model/compaction-conditions",
    "model/events",
    "model/mcp",
    "model/oauth",
    "model/persistent-preferences",
    "model/prompt",
    "model/provider",
    "model/website",
    "model/session-kkv",
    "model/session-run-state",
    "model/settings",
    "model/skills",
    "model/smart-sort-rule",
    "model/tokenizer",
    "model/vfs",
    "model/workplace",
    // —— service/llm-protocol 与 driver/sksp、driver/driver-kit/sksp{,-node}、driver/nmtp
    // 子路径已随 driver-system 与启发式估算重构撤桶退役（src/dist 均无产物，import 必失败），
    // 对应快照文件一并删除；「撤桶后 import 必须失败」的契约由 exports-resolve-api 的
    // removedKeys 守。
    // —— driver 层（3 文件；transport 桶随网络传输驱动新增）——
    "driver/tdbc",
    "driver/transport",
    "driver/cloud-sync",
] as const;

describe("public 子入口 export allowlist 快照", () => {
    for (const name of SUBPATHS) {
        it(`@novel-master/core/${name} 与快照一致`, async () => {
            const snapshot = (
                await import(`./snapshots/public-${name.replaceAll("/", "-")}-allowlist.json`, {
                    with: { type: "json" },
                })
            ).default as string[];
            const mod = await import(`@novel-master/core/${name}`);
            const actual = collectNamedExports(mod as Record<string, unknown>);
            assert.deepEqual(actual, [...snapshot].sort());
        });
    }

});
