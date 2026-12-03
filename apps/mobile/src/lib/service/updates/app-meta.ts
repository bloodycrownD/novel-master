/**
 * GitHub repo constants, URL builders, and local app version for mobile update checks.
 */

import mobilePackage from '../../../../package.json';

const GITHUB_REPO = {
    owner: 'bloodycrownD',
    name: 'novel-master',
} as const;

export const APP_VERSION = mobilePackage.version;

const repoUrl = `https://github.com/${GITHUB_REPO.owner}/${GITHUB_REPO.name}`;

export const APP_LINKS = {
    repo: repoUrl,
    releases: `${repoUrl}/releases`,
    license: `${repoUrl}/blob/main/LICENSE`,
} as const;
