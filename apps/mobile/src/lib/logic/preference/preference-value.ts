import type {Result} from '@novel-master/core/common';

/** 草稿模式（新建表单页）：value 是页面草稿，改了就回调，不落盘。 */
export type DraftPreference<T> = {mode: 'draft'; value: T; onChange: (next: T) => void};
/**
 * 立即生效模式：value 是已保存值；onCommit 落盘并返回 Result，失败由行自己回滚。
 * 失败类型收 Error：core 偏好与本地布尔偏好的写入返回 `Result<void, Error>`，AppError 是它的子类，两种写入都能直接接。
 * 页面不要在 onFailed 里再 toast：ToastHost 的 showToast 会替换当前提示，会把行已弹的「设置失败」顶掉。
 */
export type CommitPreference<T> = {mode: 'commit'; value: T; onCommit: (next: T) => Promise<Result<void, Error>>; onFailed?: (error: Error) => void};
export type Preference<T> = DraftPreference<T> | CommitPreference<T>;
/** 选项行的通用条目（分段 / 选择共用）。 */
export type PreferenceOption<T extends string> = {value: T; label: string};

/** 草稿表单的字段接线：把草稿对象的某个字段接到偏好行上，行改了就回写这一个字段。 */
export const DraftFields = {
    of: <D, K extends keyof D>(draft: D, patch: (next: Partial<D>) => void, field: K): DraftPreference<D[K]> => ({mode: 'draft', value: draft[field], onChange: next => patch({...draft, [field]: next})}),
};
