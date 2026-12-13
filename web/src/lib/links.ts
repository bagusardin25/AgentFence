// Public repository links. Every number in the Studio points to a file judges can open on GitHub.
export const REPO_URL = "https://github.com/bagusardin25/AgentFence";

export const repoFile = (path: string): string => `${REPO_URL}/blob/main/${path}`;
export const evidenceFileUrl = (name: string): string => repoFile(`evidence/${name}`);
/** In-app link that opens one file on the Policy & proof page. */
export const evidenceAnchor = (name: string): string => `#/evidence?file=${encodeURIComponent(name)}`;
/** Standalone QNX 8.0 claat codelab hosted alongside the Studio under public/codelab/. */
export const CODELAB_URL = "/codelab/secure-resource-manager-secpol/index.html";
