// The data comes from content/upstream: copied from MongoDB's RPMs and repository metadata, so
// it keeps the packages' licenses (see content/upstream/README.md). This module only reads it.
import upstream from '../../../../content/upstream/mongodb-org-9.0.json';

export interface PackageFile {
  path: string;
  /** Octal permission bits, as rpm stores them: "0755". */
  mode: string;
  type: 'file' | 'dir' | 'link';
  user: string;
  group: string;
  size: number;
  flags?: string[];
  link?: string;
}

export interface Package {
  name: string;
  epoch: number;
  version: string;
  release: string;
  arch: string;
  file: string;
  downloadSize: number;
  installedSize: number;
  /** The other packages in the repository it needs. */
  requires: string[];
  summary: string;
  description: string;
  license: string;
  group: string;
  url: string;
  sourceRpm: string;
  buildHost: string;
  buildTime: number;
  signed: { keyId: string; at: string } | null;
  files: PackageFile[];
  scripts?: { pre?: string; post?: string; preun?: string; postun?: string };
  relocations?: string[];
}

interface Upstream {
  repo: {
    id: string;
    metadataBytes: number;
    versions: Record<string, string[]>;
    newest: { name: string; arch: string; evr: string; summary: string }[];
  };
  el10: {
    versions: Record<string, string[]>;
    release: string;
    unsatisfied: Record<string, string[]>;
  };
  gpgkey: { keyId: string; userid: string; fingerprint: string; bytes: number };
  packages: Package[];
  files: Record<string, { sha256: string; text: string }>;
}

const data = upstream as unknown as Upstream;

/** mongodb-org and the packages it needs, newest of each in MongoDB's 9.0 repo for RHEL 9. */
export const PACKAGES: readonly Package[] = data.packages;
export const REPO = data.repo;
export const EL10 = data.el10;
export const GPG_KEY = data.gpgkey;
/** Text of the files the packages install that the lab shows, by path. */
export const FILE_TEXT: Readonly<Record<string, { sha256: string; text: string }>> = data.files;

export const findPackage = (name: string): Package | undefined =>
  PACKAGES.find((p) => p.name === name);

/** `version-release`, with the epoch only when it isn't 0, as dnf shows it. */
export const evr = (p: Pick<Package, 'epoch' | 'version' | 'release'>): string =>
  `${p.epoch ? `${p.epoch}:` : ''}${p.version}-${p.release}`;

/** name-[epoch:]version-release.arch */
export const nevra = (p: Package): string => `${p.name}-${evr(p)}.${p.arch}`;
