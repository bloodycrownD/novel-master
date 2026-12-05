import type { PreviewFileSelection } from "@shared/ipc-types";

/** 预览标签唯一键：统一路径模型下路径全局唯一，纯路径即键。 */
export function previewTabKey( path: PreviewFileSelection["path"] ): string {
    return path;
}
