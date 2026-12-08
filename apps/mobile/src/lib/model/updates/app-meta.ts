/**
 * GitHub repo constants, URL builders, and local app version for mobile update checks.
 */

import mobilePackage from '../../../../package.json';

const GITHUB_REPO = {
    owner: 'bloodycrownD',
    name: 'novel-master',
} as const;

const repoUrl = `https://github.com/${GITHUB_REPO.owner}/${GITHUB_REPO.name}`;

/** 本地应用元数据：updates 服务的成员直露，页面经 Services.get().updates.app 取。 */
export const AppMeta = {
    version: mobilePackage.version,
    links: {
        repo: repoUrl,
        releases: `${repoUrl}/releases`,
        license: `${repoUrl}/blob/main/LICENSE`,
    },
} as const;
