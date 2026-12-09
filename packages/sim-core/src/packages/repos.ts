import { RHEL_REPOS } from '../image';
import type { Host } from '../playground';

/** A repository as dnf reads it from /etc/yum.repos.d. */
export interface Repo {
  id: string;
  name: string;
  /** baseurl with $releasever and $basearch filled in. */
  baseurl: string;
  enabled: boolean;
  gpgcheck: boolean;
  gpgkey: string | null;
  /** What the lab knows about where baseurl points. */
  kind: 'rhel' | 'mongodb-el9' | 'mongodb-el10' | 'mongodb-other' | 'missing';
}

const TRUE = /^(1|yes|true|on)$/i;

/**
 * Every repository dnf sees: Red Hat's (from redhat.repo), then each `.repo` file in
 * /etc/yum.repos.d in name order. Files with another extension are ignored, as dnf does.
 */
export function readRepos(host: Host): Repo[] {
  const repos: Repo[] = RHEL_REPOS.map((r) => ({
    ...r,
    baseurl: 'https://cdn.redhat.com/',
    enabled: true,
    gpgcheck: true,
    gpgkey: 'file:///etc/pki/rpm-gpg/RPM-GPG-KEY-redhat-release',
    kind: 'rhel',
  }));
  const files = Object.keys(host.fs.files)
    .filter((p) => /^\/etc\/yum\.repos\.d\/[^/]+\.repo$/.test(p))
    .sort();
  for (const path of files) {
    let cur: Record<string, string> | null = null;
    const sections: [string, Record<string, string>][] = [];
    for (const raw of host.fs.files[path]!.content.split('\n')) {
      const line = raw.trim();
      if (!line || line.startsWith('#') || line.startsWith(';')) continue;
      const head = /^\[([^\]]+)\]$/.exec(line);
      if (head) sections.push([head[1]!.trim(), (cur = {})]);
      else if (cur && line.includes('=')) {
        const k = line.slice(0, line.indexOf('=')).trim().toLowerCase();
        cur[k] = line.slice(line.indexOf('=') + 1).trim();
      }
    }
    for (const [id, kv] of sections) {
      if (repos.some((r) => r.id === id)) continue;
      const baseurl = (kv.baseurl ?? '')
        .replaceAll('$releasever', '9')
        .replaceAll('$basearch', 'x86_64');
      repos.push({
        id,
        name: kv.name ?? id,
        baseurl,
        enabled: kv.enabled === undefined || TRUE.test(kv.enabled),
        // dnf.conf on RHEL sets gpgcheck=1 for every repository that doesn't say otherwise.
        gpgcheck: kv.gpgcheck === undefined || TRUE.test(kv.gpgcheck),
        gpgkey: kv.gpgkey ?? null,
        kind: classify(baseurl),
      });
    }
  }
  return repos;
}

function classify(baseurl: string): Repo['kind'] {
  const m =
    /^https?:\/\/repo\.mongodb\.org\/yum\/redhat\/(\d+)\/mongodb-org\/([\d.]+)\/x86_64\/?$/.exec(
      baseurl,
    );
  if (m?.[2] === '9.0' && m[1] === '9') return 'mongodb-el9';
  if (m?.[2] === '9.0' && m[1] === '10') return 'mongodb-el10';
  // Other MongoDB release series and RHEL versions exist, but the lab carries only 9.0.
  if (m && /^(7|8|9|10)$/.test(m[1]!) && /^(6\.0|7\.0|8\.0|8\.2)$/.test(m[2]!))
    return 'mongodb-other';
  return 'missing';
}
