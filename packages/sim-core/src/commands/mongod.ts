import type { Cmd } from '../shell/run';

/**
 * `mongod --version` from mongodb-org-server-9.0.9 on RHEL 9.8, recorded 2026-12-22
 * (fixtures/reference/mongosh-2.14.3/server-status.txt). OpenSSL is the image's own.
 */
const VERSION = `db version v9.0.9
Build Info: {
    "version": "9.0.9",
    "gitVersion": "3c0ef9430ed5f00da8d56f89630cacfa5a37ae0d",
    "openSSLVersion": "OpenSSL 3.5.8 25 Aug 2026",
    "modules": [],
    "allocator": "tcmalloc-google",
    "javascriptEngine": "mozjs-wasm",
    "environment": {
        "distmod": "rhel93",
        "distarch": "x86_64",
        "target_arch": "x86_64"
    }
}
`;

/**
 * mongod run by hand. The lab starts it through systemd, as the install page does on a package
 * install, so only --version is acted out here.
 */
export const mongod: Cmd = (c) => {
  const args = c.argv.slice(1);
  if (args[0] === '--version') {
    c.out(VERSION);
    return 0;
  }
  c.info(
    '(the lab runs mongod through systemd, as the install page does: sudo systemctl start mongod)',
  );
  c.note(
    'A package install runs mongod as a service. Edit /etc/mongod.conf, then start or restart it with systemctl.',
    'info',
  );
  return 1;
};
