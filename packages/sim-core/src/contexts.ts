import type { DirNode, FileNode } from './playground';

/**
 * SELinux file contexts, as `ls -Z` shows them. The rules are the targeted policy's
 * (selinux-policy 38.1.75, the RHEL 9.8 version) for the paths the lab has, most specific
 * first. A file someone creates takes its directory's type, and the creator's SELinux user
 * (unconfined_u for a login); `mv` keeps a file's context, `cp` gives the copy a new one.
 */
const RULES: [RegExp, string][] = [
  [/^\/home\/[^/]+$/, 'unconfined_u:object_r:user_home_dir_t:s0'],
  [/^\/home\/[^/]+\/\.ssh(\/.*)?$/, 'unconfined_u:object_r:ssh_home_t:s0'],
  [/^\/home\/[^/]+\/.+/, 'unconfined_u:object_r:user_home_t:s0'],
  [/^\/home$/, 'system_u:object_r:home_root_t:s0'],
  [/^\/root(\/.*)?$/, 'system_u:object_r:admin_home_t:s0'],
  [/^\/tmp$/, 'system_u:object_r:tmp_t:s0'],
  [/^\/tmp\/.+/, 'unconfined_u:object_r:user_tmp_t:s0'],
  [/^\/etc\/hosts$/, 'system_u:object_r:net_conf_t:s0'],
  [/^\/etc\/resolv\.conf/, 'system_u:object_r:net_conf_t:s0'],
  [/^\/etc\/(passwd|group)[-+]?$/, 'system_u:object_r:passwd_file_t:s0'],
  [/^\/etc\/g?shadow/, 'system_u:object_r:shadow_t:s0'],
  [/^\/etc\/.*hostname/, 'system_u:object_r:hostname_etc_t:s0'],
  [/^\/etc\/selinux(\/.*)?$/, 'system_u:object_r:selinux_config_t:s0'],
  [/^\/etc\/yum\.repos\.d(\/.*)?$/, 'system_u:object_r:system_conf_t:s0'],
  [/^\/etc\/sysctl\.(conf|d(\/.*)?)$/, 'system_u:object_r:system_conf_t:s0'],
  [/^\/etc\/firewalld(\/.*)?$/, 'system_u:object_r:firewalld_etc_rw_t:s0'],
  [/^\/etc\/ssh\/ssh_host.*_key(\.pub)?$/, 'system_u:object_r:sshd_key_t:s0'],
  [/^\/etc\/systemd\/system(\/.*)?$/, 'system_u:object_r:systemd_unit_file_t:s0'],
  [/^\/etc(\/.*)?$/, 'system_u:object_r:etc_t:s0'],
  [/^\/usr\/bin\/mongo[ds]$/, 'system_u:object_r:mongod_exec_t:s0'],
  [/^\/usr\/s?bin(\/.*)?$/, 'system_u:object_r:bin_t:s0'],
  [/^\/usr\/lib\/systemd\/system\/mongo[ds]/, 'system_u:object_r:mongod_unit_file_t:s0'],
  [/^\/usr\/lib\/systemd\/system\/firewalld/, 'system_u:object_r:firewalld_unit_file_t:s0'],
  [/^\/usr\/lib\/systemd\/system(\/.*)?$/, 'system_u:object_r:systemd_unit_file_t:s0'],
  [/^\/usr\/lib(\/.*)?$/, 'system_u:object_r:lib_t:s0'],
  [/^\/usr(\/.*)?$/, 'system_u:object_r:usr_t:s0'],
  [/^\/var\/lib\/mongo/, 'system_u:object_r:mongod_var_lib_t:s0'],
  [/^\/var\/log\/mongo/, 'system_u:object_r:mongod_log_t:s0'],
  [/^\/var\/log\/firewalld/, 'system_u:object_r:firewalld_var_log_t:s0'],
  [/^\/var\/log(\/.*)?$/, 'system_u:object_r:var_log_t:s0'],
  [/^\/var\/lib(\/.*)?$/, 'system_u:object_r:var_lib_t:s0'],
  [/^\/var(\/.*)?$/, 'system_u:object_r:var_t:s0'],
  [/^\/run(\/.*)?$/, 'system_u:object_r:var_run_t:s0'],
  [/^\/proc\/sys\/vm(\/.*)?$/, 'system_u:object_r:sysctl_vm_t:s0'],
  [/^\/proc\/sys\/kernel(\/.*)?$/, 'system_u:object_r:sysctl_kernel_t:s0'],
  [/^\/proc\/sys\/net(\/.*)?$/, 'system_u:object_r:sysctl_net_t:s0'],
  [/^\/proc\/sys\/fs(\/.*)?$/, 'system_u:object_r:sysctl_fs_t:s0'],
  [/^\/proc\/sys(\/.*)?$/, 'system_u:object_r:sysctl_t:s0'],
  [/^\/proc(\/.*)?$/, 'system_u:object_r:proc_t:s0'],
  [/^\/sys(\/.*)?$/, 'system_u:object_r:sysfs_t:s0'],
  [/^\/$/, 'system_u:object_r:root_t:s0'],
];

/** The policy's context for a path (what restorecon would set). */
export function defaultContext(path: string): string {
  return RULES.find(([re]) => re.test(path))?.[1] ?? 'system_u:object_r:default_t:s0';
}

export const contextOf = (path: string, node: FileNode | DirNode): string =>
  node.context ?? defaultContext(path);

/**
 * The context a new file gets: its directory's type (in /tmp, user_tmp_t), with the SELinux user
 * of whoever created it. Logins, sudo included, run as unconfined_u.
 */
export function newContext(path: string, dir: string, dirNode: DirNode): string | undefined {
  if (/^\/(home|tmp)\//.test(path)) return undefined;
  const parent = contextOf(dir, dirNode);
  const type = parent.split(':')[2]!;
  const made =
    type === 'tmp_t'
      ? 'unconfined_u:object_r:user_tmp_t:s0'
      : type === 'user_home_dir_t'
        ? 'unconfined_u:object_r:user_home_t:s0'
        : `unconfined_u:object_r:${type}:s0`;
  return made === defaultContext(path) ? undefined : made;
}
