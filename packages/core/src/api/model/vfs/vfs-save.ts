/**
 * @module api/model/vfs/vfs-save
 */

/** 用户保存文件的结果：内容是否变化；变化时是这次记出的版本号，没变时为 null。 */
export type VfsSaveResult = {
    readonly changed: boolean;
    readonly version: number | null;
};
