# Licensing

The repository holds material under four licenses. It also holds output recorded from real program runs, in the table's last row.

| Path                                             | What it is                                                                                                                                                                                                                                                                                                                                                   | License                                                                                                                                      |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Everything not listed below                      | The code                                                                                                                                                                                                                                                                                                                                                     | MIT, in LICENSE                                                                                                                              |
| `content/docmap/`, `content/en/`                 | Lesson text, and text quoted from the MongoDB documentation                                                                                                                                                                                                                                                                                                  | CC BY-NC-SA 3.0 US, in LICENSE-content                                                                                                       |
| `content/upstream/`                              | Files and data copied from MongoDB's packages and SELinux policy, from RHEL's firewalld and TuneD packages, and mongosh's help text                                                                                                                                                                                                                          | The license of the package or repository each came from (below)                                                                              |
| `packages/sim-core/fixtures/reference/`          | Short samples from Red Hat's UBI 9.8 image, from open source projects' source code, and from runs of systemd, firewalld, mongod, mongosh, dnf, git, make and everyday tools (coreutils, grep, sed, procps, iproute, iputils) in UBI 9.8 and AlmaLinux 9 containers, used as test evidence                                                                    | Each sample keeps its source's license; `sources.json` names the source                                                                      |
| `apps/web/src/terminal/fixtures/`                | Saved labs for the tests: the servers' files, what was typed and what the terminal showed. All of them have files from the RHEL image and commands from the MongoDB documentation. Most also have files from MongoDB's packages and lines from mongod's log. The one of the replica set has firewalld's files too, and the one about RHEL's settings TuneD's | Files: the license of the package each came from (below). Log lines: as in the next row. Commands from the documentation: CC BY-NC-SA 3.0 US |
| `packages/sim-core/src/mongod/recorded-log.json` | The lines mongod 9.0.9 wrote to its log on test runs, with the parts that change on each run swapped for placeholders. `src/commands/mongod.ts` also holds what `mongod --version` printed                                                                                                                                                                   | Output of mongod (SSPL v1, MongoDB, Inc.); see `sources.json`, entry `mongod-9.0.9`                                                          |

## Files from MongoDB's packages

These are in `content/upstream/mongodb-org-9.0.json`, copied unchanged.

| What                                                                                             | Copied from                                                   | License                                           |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- | ------------------------------------------------- |
| The text of `/etc/mongod.conf` and `/usr/lib/systemd/system/mongod.service`                      | mongodb-org-server-9.0.9-1.el9.x86_64.rpm                     | SSPL v1, MongoDB, Inc.                            |
| Names, versions, sizes, file lists, install scripts and descriptions of the mongodb-org packages | MongoDB's RHEL 9 yum repository and the packages' RPM headers | SSPL v1, MongoDB, Inc.                            |
| The same for mongodb-database-tools                                                              | The same repository                                           | Apache 2.0                                        |
| The same for mongodb-mongosh                                                                     | The same repository                                           | Apache 2.0 and proprietary, as the package states |

The lab copies these files so that a simulated install shows exactly what a real one does. If you redistribute them, follow the package's license.

## MongoDB's SELinux policy

`content/upstream/mongodb-selinux.json` has the files of github.com/mongodb/mongodb-selinux at commit 18181652, copied unchanged. They are under the GPL, version 2 or later, and the repository's COPYING file is one of them. A simulated `git clone` of the policy creates these files, and the tests check that each still matches its sha256.

## firewalld's files

`content/upstream/firewalld.json` holds files from the firewalld-1.3.4-20.el9_8 package, copied unchanged from AlmaLinux 9's build: the zone and policy definitions in `/usr/lib/firewalld`, the service definitions the default zones use, `/etc/firewalld/firewalld.conf` and the unit file. It also lists every service's ports, read from the package's service files, and the help text in `/usr/bin/firewall-cmd`. All of it is under the GPL, version 2 or later. When a lesson installs firewalld, the lab writes these files to the server, and the tests check each one against its sha256.

The simulator's code prints firewall-cmd's and firewalld's messages as the recordings show them. Two are Python tracebacks the daemon logs, and they quote a few lines of firewalld's source.

## TuneD's files

`content/upstream/tuned.json` holds three files of the tuned-2.27.0-2.el9_8 package, copied unchanged from AlmaLinux 9.8's build: `/etc/tuned/tuned-main.conf` and the profiles `virtual-guest` and `throughput-performance`. It also has the name and the one-line summary of every profile in the package. All of it is under the GPL, version 2 or later. Every server in the lab starts with these files, and the tests check each one against its sha256.

## Files from the RHEL image

`packages/sim-core/src/image.ts` holds the text of five files every server starts with, as the packages ship them. The login user's `.bash_logout`, `.bash_profile` and `.bashrc` are bash's `/etc/skel` files from bash-5.1.8, under the GPL, version 3 or later. `/etc/sysctl.conf`, which holds comments and no settings, comes from systemd-udev 252, under the LGPL, version 2.1 or later. `/etc/selinux/config` comes from selinux-policy 38.1.75, under the GPL, version 2 or later.

## Everyday commands

The lab prints what ls, cp, grep, sed, ps, ss and the other everyday tools print, as the recordings in `fixtures/reference/rhel-9.8-everyday` show it. The code that lays out their output is the lab's own. It follows the rules of the programs themselves: how GNU ls fits names into columns (coreutils, GPL version 3 or later), how ss spreads its columns over the terminal's width (iproute2, GPL version 2 or later), and how bash's `ulimit -a` lines up its labels (GPL version 3 or later).

## mongosh's help text

`content/upstream/mongosh.json` has what mongosh 2.14.3 prints for `--help`, `help` and `rs.help()`. The text comes from the mongodb-mongosh-2.14.3 package and matches the source at github.com/mongodb-js/mongosh, tag v2.14.3. mongosh is under the Apache License 2.0. Its shorter messages (the greeting, the telemetry notice, error names) are in the simulator's code, as the recordings show them.

The lab lays out values the way mongosh does, with Node.js's `util.inspect`: where lines break, how arrays line up in columns, when nesting turns into `[Object]`. The code in `packages/sim-core/src/mongosh/inspect.ts` is the lab's own, but it follows the rules in Node.js's `lib/internal/util/inspect.js`, which is under the MIT license, copyright Node.js contributors.

## xterm.js

The terminal is drawn by xterm.js 6.0.0 and its fit add-on 0.11.0, from the `@xterm/xterm` and `@xterm/addon-fit` packages. Both are under the MIT license, copyright the xterm.js authors, SourceLair Private Company and Christopher Jeffrey. Minifying the site's JavaScript drops license notices, so `/licenses.txt` on the site has them, along with those of Next.js, React and the fonts.

## Fonts

The site serves three open fonts, all under the SIL Open Font License 1.1. They come unchanged from @fontsource packages (version 5.3.1), which carry the license text, and the built site includes their font files.

| Font                       | Package                                  | Copyright                                                |
| -------------------------- | ---------------------------------------- | -------------------------------------------------------- |
| Atkinson Hyperlegible Next | `@fontsource/atkinson-hyperlegible-next` | 2020-2024 The Atkinson Hyperlegible Next Project Authors |
| Atkinson Hyperlegible Mono | `@fontsource/atkinson-hyperlegible-mono` | 2020-2024 The Atkinson Hyperlegible Mono Project Authors |
| Barlow Semi Condensed      | `@fontsource/barlow-semi-condensed`      | 2017 The Barlow Project Authors                          |
