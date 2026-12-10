/**
 * CloudSyncRecordedResult 编解码（记账值「结果枚举 + 可选明细」契约的单元面）。
 *
 * 锁三代旧值的读侧兼容：裸枚举（mobile B4 底账逐字）、`<枚举>:<明细>`（核心
 * 统一记账新形态，明细是记账时手里错误的 message 数据）、旧桌面中文文案
 * （`成功：… / 失败：…`，遗留展示文案原样透传，逐字不报错）；空值收 undefined
 * （无记账）。
 *
 * @module test/cloud-sync/cloud-sync-record
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CloudSyncRecordedResult } from "../../src/api/model/cloud-sync/cloud-sync-record.js";

describe("CloudSyncRecordedResult 编解码（记账值契约）", () => {
    it("encode：无明细落裸枚举，有明细落 <枚举>:<明细>", () => {
        assert.equal(CloudSyncRecordedResult.encode("success"), "success");
        assert.equal(CloudSyncRecordedResult.encode("already_up_to_date"), "already_up_to_date");
        assert.equal(CloudSyncRecordedResult.encode("error", "远端返回错误"), "error:远端返回错误");
        assert.equal(CloudSyncRecordedResult.encode("cancelled", "Request aborted"), "cancelled:Request aborted");
        assert.equal(CloudSyncRecordedResult.encode("error", ""), "error");
    });

    it("parse：裸枚举按枚举收、带明细拆枚举与明细", () => {
        assert.deepEqual(CloudSyncRecordedResult.parse("success"), { result: "success" });
        assert.deepEqual(CloudSyncRecordedResult.parse("error"), { result: "error" });
        assert.deepEqual(CloudSyncRecordedResult.parse("cancelled:Request aborted"), { result: "cancelled", detail: "Request aborted" });
        // 明细本身含冒号：只按第一个冒号拆，明细逐字保留。
        assert.deepEqual(CloudSyncRecordedResult.parse("error:请先配置云存储: endpoint 为空"), { result: "error", detail: "请先配置云存储: endpoint 为空" });
    });

    it("parse：旧桌面中文文案按遗留展示文案原样透传（逐字，不报错）", () => {
        assert.deepEqual(CloudSyncRecordedResult.parse("成功：已同步至 rev 3"), { result: "成功：已同步至 rev 3" });
        assert.deepEqual(CloudSyncRecordedResult.parse("成功：已是最新"), { result: "成功：已是最新" });
        assert.deepEqual(CloudSyncRecordedResult.parse("失败：请先配置云存储"), { result: "失败：请先配置云存储" });
        assert.deepEqual(CloudSyncRecordedResult.parse("失败：Request aborted"), { result: "失败：Request aborted" });
    });

    it("parse：空值收 undefined（无记账）", () => {
        assert.equal(CloudSyncRecordedResult.parse(undefined), undefined);
        assert.equal(CloudSyncRecordedResult.parse(""), undefined);
        assert.equal(CloudSyncRecordedResult.parse("   "), undefined);
    });
});
