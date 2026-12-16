/**
 * @module api/model/vfs/vfs-save
 */

/** 用户保存文件的入参：要保存的路径和保存后的全文。文件原本在不在、改了哪些行，由保存通道自己查。 */
export type UserVfsSaveParams = {
    readonly path: string;
    readonly fileContentAtSave: string;
    /** 走替换（edit）方式落盘时是否替换全部匹配。 */
    readonly replaceAll?: boolean;
};
