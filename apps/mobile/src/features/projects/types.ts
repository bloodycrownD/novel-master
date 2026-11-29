/** 复制请求的落点：copied = 已复制；ignored = 该项目正在复制中，本次没有发出请求。 */
export type ProjectCopyOutcome = 'copied' | 'ignored';

// lib 产出的结果类型在这里转出口，功能内部只认 features/projects/types 这一个入口。
export type {ProjectIconChoice} from '@/lib/repository/project-icon.repository';
export type {ProjectDeleteVerdict, ProjectEvictContext} from '@/lib/manager/project-lifecycle.manager';
