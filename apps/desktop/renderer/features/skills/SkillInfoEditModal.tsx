/**
 * 编辑技能信息弹窗（改名 + 展示名 + 描述编辑同一提交）。
 *
 * - 提交走 ipcSkillsUpdate：location 是当前技能位置，skill 是改后的 Skill 实体；
 *   core 单事务搬目录并重写 SKILL.md。仅把真正变更的字段放进 with（判定与提交值均先 trim）。
 * - 技能名校验消费 core validateSkillName（与 mobile 同口径），输入期以 reason 作内联提示。
 * - 展示名（displayName，A-1）：保存前经 SkillName.validateDisplayName（本层翻译）先验，
 *   清空本地即拦（不支持「删除展示名」语义）。
 * - 改名时由 core 按 skill 的新位置搬目录并重写 SKILL.md；目标位置已有同名技能时核心拒绝。
 * - invalid 技能入口由调用方禁用（SkillText.from 对无效技能原样写回），本组件不处理 invalid 态。
 */
import { useEffect, useState } from "react";
import { SkillDtoCodec, validateSkillDisplayName, validateSkillName, type Skill } from "@shared/logic/skills";
import type { SkillToolRef } from "@shared/ipc-types";
import { ipcSkillsUpdate } from "@/ipc/client";
import { toSkillRef } from "./skill-ui";
import { coreT } from "@shared/logic/core-i18n";

type SkillInfoEditModalProps = {
    open: boolean;
    /** 待编辑技能实体；关闭或未选中时为 null。 */
    skill: Skill | null;
    onClose: () => void;
    /** 保存成功；参数为最新定位（可能已改名）。 */
    onSaved: (ref: SkillToolRef) => void;
};

export function SkillInfoEditModal({
    open,
    skill,
    onClose,
    onSaved,
}: SkillInfoEditModalProps) {
    const [name, setName] = useState(skill?.name ?? "");
    const [displayName, setDisplayName] = useState(skill?.displayName ?? "");
    const [description, setDescription] = useState(skill?.description ?? "");
    const [error, setError] = useState<string | undefined>();
    const [saving, setSaving] = useState(false);

    // 每次打开以当前值重置（技能切换/描述外部变更都跟随）
    useEffect(() => {
        if (open && skill != null) {
            setName(skill.name);
            setDisplayName(skill.displayName ?? "");
            setDescription(skill.description ?? "");
            setError(undefined);
        }
    }, [open, skill]);

    // nm-style: keep-branch — Hooks 已执行完，按 open 与 skill 空值早退，弹窗主体保持平铺。
    if (!open || skill == null) {
        return null;
    }

    const trimmedName = name.trim();
    const trimmedDisplayName = displayName.trim();
    const trimmedDesc = description.trim();
    const nameChanged = trimmedName !== skill.name;
    const displayNameChanged = trimmedDisplayName !== (skill.displayName ?? "");
    const descChanged = trimmedDesc !== (skill.description ?? "");
    // 与 mobile 同口径：输入期即出 core 校验 reason
    const nameIssue = nameChanged && name.length > 0 ? validateSkillName(trimmedName) : null;
    let displayNameIssue: string | null = null;
    if (displayNameChanged) {
        if (trimmedDisplayName.length === 0) {
            displayNameIssue = coreT({key: "ui.skills.display_name_required"});
        } else {
            displayNameIssue = validateSkillDisplayName(trimmedDisplayName);
        }
    }
    const canSubmit = !saving && (nameChanged || displayNameChanged || descChanged) && nameIssue == null && displayNameIssue == null && name.length > 0;

    const handleConfirm = async () => {
        if (!canSubmit) {
            return;
        }
        setSaving(true);
        setError(undefined);
        try {
            const nextSkill = skill.with({
                ...(nameChanged ? { name: trimmedName } : {}),
                ...(displayNameChanged ? { displayName: trimmedDisplayName } : {}),
                ...(descChanged ? { description: trimmedDesc } : {}),
            });
            const res = await ipcSkillsUpdate({
                location: {
                    domain: skill.domain,
                    ...(skill.domain === "project" && skill.projectId != null
                        ? { projectId: skill.projectId }
                        : {}),
                    name: skill.name,
                },
                skill: SkillDtoCodec.to(nextSkill),
            });
            if (!res.ok) {
                setError(res.error.message);
                return;
            }
            onSaved(toSkillRef(skill.domain, nameChanged ? trimmedName : skill.name, skill.projectId ?? undefined));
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
                    {coreT({key: "ui.skills.name_label_plain"})}
                </p>
                <input
                    className="text-prompt-modal__input"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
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
