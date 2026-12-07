import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import * as compaction from "@novel-master/core/compaction";
// api/internal 重组：DepthSlice 已随 /compaction 桶收窄退出公开面，「重复 re-export
// 同源」命题换到保留符号 Compaction 上——子入口与内部实现必须仍是同一对象（plan §7）。
import {  Compaction  } from "../../src/api/service/compaction-conditions/impl/run-compaction.service.js";

describe("重复 re-export 一致性", () => {
    it("compaction 子入口与 run-compaction 源同源", () => {
        assert.equal(compaction.Compaction, Compaction);
    });
});
