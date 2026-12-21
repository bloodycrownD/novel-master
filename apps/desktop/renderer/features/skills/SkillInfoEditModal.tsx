/**
 * 编辑技能信息弹窗（改名 + 展示名 + 描述编辑同一提交）。
 *
 * - 提交走 ipcSkillsUpdate（core 单事务：目录迁移 + front matter 同步）；仅提交真正变更的字段（判定与提交值均先 trim）。
 * - 技能名校验消费 core validateSkillName（与 mobile 同口径，含保留名
 *   SKILL.md 与空白全口径），输入期以 reason 作内联提示。
 * - 展示名（displayName，A-1）：任意文字可填；保存校验（非法字符/重名）在
 *   core，错误经 IPC message 回显。清空不支持的「删除展示名」语义（core
 *   validateDisplayName 拒空串），本地即拦。
 * - global 域内置技能名称框只读（core 侧 BUILTIN_SKILL_RENAME 双保险）；
 *   仅改描述/展示名对内置技能放行。
 * - invalid 技能入口由调用方禁用（core 侧跳过 front matter 重写双保险），
 *   本组件不处理 invalid 态。
 */
import { useEffect, useState } from "react";
import { BUILTIN_SKILL_NAMES, validateSkillName } from "@shared/logic/skills";
import type { SkillRefDto } from "@shared/ipc-types";
import { ipcSkillsUpdate } from "@/ipc/client";
import { toSkillRef } from "./skill-ui";
import { coreT } from "@shared/logic/core-i18n";

type SkillInfoEditModalProps = {
    open: boolean;
    /** 待编辑技能（含域定位）。 */
    skillRef: SkillRefDto;
    currentName: string;
    /** 当前展示名（frontmatter displayName；null = 未写，展示回落 name）。 */
    currentDisplayName: string | null;
    currentDescription: string | null;
    onClose: () => void;
    /** 保存成功；参数为最新定位（可能已改名）。 */
    onSaved: (ref: SkillRefDto) => void;
};

export function SkillInfoEditModal({
    open,
    skillRef,
    currentName,
    currentDisplayName,
    currentDescription,
    onClose,
    onSaved,
}: SkillInfoEditModalProps) {
    const [name, setName] = useState(currentName);
    const [displayName, setDisplayName] = useState(currentDisplayName ?? "");
    const [description, setDescription] = useState(currentDescription ?? "");
    const [error, setError] = useState<string | undefined>();
    const [saving, setSaving] = useState(false);

    // 每次打开以当前值重置（技能切换/描述外部变更都跟随）
    useEffect(() => {
        if (open) {
            setName(currentName);
            setDisplayName(currentDisplayName ?? "");
            setDescription(currentDescription ?? "");
            setError(undefined);
        }
    }, [open, currentName, currentDisplayName, currentDescription]);

    if (!open) {
        return null;
    }

    const builtin = skillRef.domain === "global" && BUILTIN_SKILL_NAMES.has(skillRef.name);
    const trimmedName = name.trim();
    const trimmedDisplayName = displayName.trim();
    const trimmedDesc = description.trim();
    const nameChanged = !builtin && trimmedName !== currentName;
    const displayNameChanged = trimmedDisplayName !== (currentDisplayName ?? "");
    const descChanged = trimmedDesc !== (currentDescription ?? "");
    // 与 mobile 同口径：输入期即出 core 校验 reason（含保留名 SKILL.md）
    const nameIssue = nameChanged && name.length > 0 ? validateSkillName(trimmedName) : null;
    // core 侧不支持清空展示名（validateDisplayName 拒空串）：本地即拦，防把
    // 「清除」当提交打出 core 的 SKILL_INVALID_NAME。
    const displayNameIssue = displayNameChanged && trimmedDisplayName.length === 0 ? coreT({key: "ui.skills.display_name_required"}) : null;
    const canSubmit = !saving && (nameChanged || displayNameChanged || descChanged) && nameIssue == null && displayNameIssue == null && name.length > 0;

    const handleConfirm = async () => {
        if (!canSubmit) {
            return;
        }
        setSaving(true);
        setError(undefined);
        try {
            const res = await ipcSkillsUpdate({
                location: {
                    domain: skillRef.domain,
                    ...(skillRef.domain === "project" && skillRef.projectId != null
                        ? { projectId: skillRef.projectId }
                        : {}),
                    name: skillRef.name,
                },
                ...(nameChanged ? { newLocation: { domain: skillRef.domain, ...(skillRef.domain === "project" && skillRef.projectId != null ? { projectId: skillRef.projectId } : {}), name: trimmedName } } : {}),
                ...(displayNameChanged ? { displayName: trimmedDisplayName } : {}),
                ...(descChanged ? { description: trimmedDesc } : {}),
            });
            if (!res.ok) {
                setError(res.error.message);
                return;
            }
            onSaved( nameChanged ? toSkillRef(skillRef.domain, trimmedName, skillRef.projectId) : skillRef );
            onClose();
        } catch (err) {
            // 对齐 mobile：IPC 极端失败（如 bridge 断连）以页面错误提示，不静默
            setError(err instanceof Error ? err.message : String(err));
            return;
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="text-prompt-overlay" onClick={onClose}>
            <div
                className="text-prompt-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="skill-info-edit-title"
                onClick={(e) => e.stopPropagation()}
            >
                <h3 id="skill-info-edit-title" className="text-prompt-modal__title">
                    {coreT({key: "ui.skills.edit_info"})}
                </h3>
                <p className="text-prompt-modal__label">
                    {builtin ? coreT({key: "ui.skills.name_label_builtin_hint"}) : coreT({key: "ui.skills.name_label_plain"})}
                </p>
                <input
                    className="text-prompt-modal__input"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    readOnly={builtin}
                    autoFocus
                />
                {nameIssue ? (
                    <p className="new-skill-modal__error">{nameIssue}</p>
                ) : null}
                <p className="text-prompt-modal__label">{coreT({key: "ui.skills.display_name_label"})}</p>
                <input
                    className="text-prompt-modal__input"
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder={coreT({key: "ui.skills.display_name_hint"})}
                />
                {displayNameIssue ? (
                    <p className="new-skill-modal__error">{displayNameIssue}</p>
                ) : null}
                <p className="text-prompt-modal__label">{coreT({key: "ui.skills.desc_label_desktop"})}</p>
                <textarea
                    className="text-prompt-modal__input new-skill-modal__desc"
                    rows={3}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder={coreT({key: "ui.skills.desc_hint_desktop"})}
                />
                {error ? <p className="new-skill-modal__error">{error}</p> : null}
                <div className="text-prompt-modal__actions">
                    <button type="button" className="text-prompt-modal__btn" onClick={onClose}>
                        {coreT({key: "ui.common.cancel"})}
                    </button>
                    <button
                        type="button"
                        className="text-prompt-modal__btn text-prompt-modal__btn--primary"
                        disabled={!canSubmit}
                        onClick={() => void handleConfirm()}
                    >
                        {saving ? coreT({key: "ui.common.saving"}) : coreT({key: "ui.common.save"})}
                    </button>
                </div>
            </div>
        </div>
    );
}
