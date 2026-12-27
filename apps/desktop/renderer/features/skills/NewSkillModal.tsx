/**
 * 新建技能弹窗：手进模板或从 ZIP 导入预填（技能名 + 描述 + 存储域分段 + 项目下拉）。
 *
 * 两条路最终都交给后端一个 Skill 实体 + 附加文件：手进创建用 SkillDoc 拼模板作为
 * SKILL.md 原文；导入 = 选 zip → 本地 SkillZip 纯解析出元数据与文件（可改 name/description），
 * SKILL.md 那条作为实体原文、表单值与包内不同时用 `skill.with(...)` 表达，其余文件作为 files。
 * 后端 insert 负责域内同名查重，并把 skill（SKILL.md 经 SkillText 转出）与附加文件落进新技能目录。
 * 会话技能面板（默认项目域）与设置·技能管理页（预选当前 tab 域）共用。
 */
import { useEffect, useState } from "react";
import {
    SKILL_ENTRY_FILE,
    SkillDoc,
    SkillDtoCodec,
    SkillZip,
    validateSkillName,
    type Skill,
    type SkillFile,
    type SkillZipInfo,
} from "@shared/logic/skills";
import type { ProjectDto, SkillDomainDto, SkillToolRef } from "@shared/ipc-types";
import { ipcSkillsInsert, ipcSkillsQuery, ipcVfsZipPick } from "@/ipc/client";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { coreT } from "@shared/logic/core-i18n";
import { toSkillRef } from "./skill-ui";

type ImportedSkillZip = SkillZipInfo & { readonly skillMd: string };

type NewSkillModalProps = {
    open: boolean;
    /** 打开时预选的域；会话面板传 'project'，管理页随当前 tab。 */
    defaultDomain?: SkillDomainDto;
    /** 域为项目时的默认项目。 */
    defaultProjectId?: string;
    projects: readonly ProjectDto[];
    onClose: () => void;
    onCreated: (ref: SkillToolRef) => void;
};

export function NewSkillModal({
    open,
    defaultDomain = "project",
    defaultProjectId,
    projects,
    onClose,
    onCreated,
}: NewSkillModalProps) {
    const [name, setName] = useState("");
    const [description, setDescription] = useState("");
    const [domain, setDomain] = useState<SkillDomainDto>(defaultDomain);
    const [projectId, setProjectId] = useState(defaultProjectId ?? projects[0]?.id ?? "");
    const [error, setError] = useState<string | undefined>();
    const [saving, setSaving] = useState(false);
    const [importing, setImporting] = useState(false);
    const [imported, setImported] = useState<ImportedSkillZip | null>(null);

    useEffect(() => {
        if (open) {
            setName("");
            setDescription("");
            setDomain(defaultDomain);
            setProjectId(defaultProjectId ?? projects[0]?.id ?? "");
            setError(undefined);
            setImported(null);
        }
    }, [open, defaultDomain, defaultProjectId, projects]);

    if (!open) {
        return null;
    }

    const trimmedName = name.trim();
    const trimmedDesc = description.trim();
    const canSubmit = !saving && trimmedName.length > 0 && trimmedDesc.length > 0;

    /** 选 zip → 预检 → 预填 name/description（可改）；取消选择不动表单。 */
    const handleImport = async () => {
        if (importing) {
            return;
        }
        setImporting(true);
        setError(undefined);
        try {
            const pickRes = await ipcVfsZipPick();
            if (!pickRes.ok) {
                setError(pickRes.error.message);
                return;
            }
            if (pickRes.data == null) {
                return;
            }
            const previewRes = await SkillZip.parse(pickRes.data);
            if (!previewRes.ok) {
                setError(previewRes.error.message);
                return;
            }
            const preview = previewRes.value;
            if (preview.skillMd == null) {
                setError(coreT({key: "ui.skills.zip_root_missing"}));
                return;
            }
            setImported({ ...preview, skillMd: preview.skillMd });
            setName(preview.name ?? "");
            setDescription(preview.description ?? "");
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setImporting(false);
        }
    };

    const handleConfirm = async () => {
        if (!canSubmit) {
            return;
        }
        // 技能名输入校验：消费 core validateSkillName（与 SkillInfoEditModal 同源，
        // 空白/斜杠/「.」开头/保留名全口径 per-case reason，coreT 直出文案）。
        const nameIssue = validateSkillName(trimmedName);
        if (nameIssue != null) {
            setError(nameIssue);
            return;
        }
        if (domain === "project" && !projectId) {
            setError(coreT({key: "ui.skills.project_required"}));
            return;
        }
        setSaving(true);
        setError(undefined);
        try {
            // 域内查重（后端也会拒，但这里先给出行级报错）
            const listRes = await ipcSkillsQuery( domain === "global" ? { domain } : { domain, projectId } );
            if (listRes.ok) {
                if (listRes.data.some((s) => s.name === trimmedName)) {
                    setError(coreT({key: "ui.skills.domain_name_conflict", params: {name: trimmedName}}));
                    return;
                }
            }
            const finalProjectId = domain === "project" ? projectId : null;
            let skill: Skill;
            if (imported == null) {
                const source = SkillDoc.create(trimmedName, trimmedDesc, null, "desktop");
                skill = SkillDtoCodec.fromSource({ name: trimmedName, domain, projectId: finalProjectId, version: null, source });
            } else {
                const base = SkillDtoCodec.fromSource({
                    name: imported.name ?? trimmedName,
                    domain,
                    projectId: finalProjectId,
                    version: null,
                    source: imported.skillMd,
                });
                skill = base.with({
                    name: trimmedName,
                    ...(imported.description !== trimmedDesc ? { description: trimmedDesc } : {}),
                });
            }
            const files: readonly SkillFile[] = imported == null ? [] : imported.files.filter((file) => file.path !== SKILL_ENTRY_FILE);
            const res = await ipcSkillsInsert({
                skill: SkillDtoCodec.to(skill),
                files,
            });
            if (!res.ok) {
                setError(res.error.message);
                return;
            }
            onCreated(toSkillRef(domain, trimmedName, projectId));
            onClose();
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="text-prompt-overlay" onClick={onClose}>
            <div
                className="text-prompt-modal text-prompt-modal--wide"
                role="dialog"
                aria-modal="true"
                aria-labelledby="new-skill-title"
                onClick={(e) => e.stopPropagation()}
            >
                <h3 id="new-skill-title" className="text-prompt-modal__title">
                    {coreT({key: "ui.skills.new_title"})}
                </h3>
                {imported != null ? (
                    <div className="new-skill-modal__import-row">
                        <span className="new-skill-modal__import-info">{coreT({key: "ui.skills.zip_imported_info", params: {count: imported.files.length}})}</span>
                        <button
                            type="button"
                            className="new-skill-modal__import-clear"
                            onClick={() => setImported(null)}
                        >
                            {coreT({key: "ui.common.remove"})}
                        </button>
                    </div>
                ) : (
                    <button
                        type="button"
                        className="new-skill-modal__import-btn"
                        disabled={importing}
                        onClick={() => void handleImport()}
                    >
                        {importing ? coreT({key: "ui.skills.reading_zip"}) : coreT({key: "ui.skills.importing_zip"})}
                    </button>
                )}
                <p className="text-prompt-modal__label">{coreT({key: "ui.skills.name_label_manage_hint"})}</p>
                <input
                    className="text-prompt-modal__input"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={coreT({key: "ui.skills.name_example_desktop"})}
                    autoFocus
                />
                <p className="text-prompt-modal__label">{coreT({key: "ui.skills.desc_required_label"})}</p>
                <textarea
                    className="text-prompt-modal__input new-skill-modal__desc"
                    rows={3}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder={coreT({key: "ui.skills.desc_hint_desktop"})}
                />
                <p className="text-prompt-modal__label">{coreT({key: "ui.skills.domain_label"})}</p>
                <SegmentedControl
                    aria-label={coreT({key: "ui.skills.domain_label"})}
                    value={domain}
                    options={[
                        { value: "global", label: coreT({key: "ui.skills.domain_global"}) },
                        { value: "project", label: coreT({key: "ui.skills.domain_project"}) },
                    ]}
                    onChange={(next) => setDomain(next as SkillDomainDto)}
                />
                {domain === "project" ? (
                    <>
                        <p className="text-prompt-modal__label">{coreT({key: "ui.skills.project_label"})}</p>
                        <select
                            className="text-prompt-modal__input"
                            value={projectId}
                            onChange={(e) => setProjectId(e.target.value)}
                        >
                            {projects.length === 0 ? <option value="">{coreT({key: "ui.skills.no_projects_option"})}</option> : null}
                            {projects.map((p) => (
                                <option key={p.id} value={p.id}>
                                    {p.name}
                                </option>
                            ))}
                        </select>
                    </>
                ) : null}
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
                        {saving ? coreT({key: "ui.common.creating"}) : coreT({key: "ui.skills.create_and_edit"})}
                    </button>
                </div>
            </div>
        </div>
    );
}
