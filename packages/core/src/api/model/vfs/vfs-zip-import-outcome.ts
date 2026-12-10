/**
 * VFS zip 导入结果契约（R3 `VfsIoService.importZipArchive` 返回类型；数据类型
 * 随服务签名对外）。本成员是「已确认字节直写」语义——确认协议在调用方
 * （desktop handler 的未确认映射、mobile hook 的确认弹窗），核心收到字节时
 * 确认已成立，故只有 done 形态。
 *
 * @module api/model/vfs/vfs-zip-import-outcome
 */

/** zip 子树整替换完成（写入 / 跳过计数；跳过恒为 0——导入语义零跳过）。 */
export interface VfsZipImportOutcome {
    readonly kind: "done";
    readonly written: number;
    readonly skipped: number;
}
