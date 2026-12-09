# Licensing

The repository holds material under four licenses.

| Path                                    | What it is                                                                                                   | License                                                                 |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| Everything not listed below             | The code                                                                                                     | MIT, in LICENSE                                                         |
| `content/docmap/`, `content/en/`        | Lesson text, and text quoted from the MongoDB documentation                                                  | CC BY-NC-SA 3.0 US, in LICENSE-content                                  |
| `content/upstream/`                     | Files and data copied from MongoDB's packages                                                                | The license of the package each came from (below)                       |
| `packages/sim-core/fixtures/reference/` | Short samples from Red Hat's UBI 9.8 image and from open source projects' source code, used as test evidence | Each sample keeps its source's license; `sources.json` names the source |

## Files from MongoDB's packages

These are in `content/upstream/mongodb-org-9.0.json`, copied unchanged.

| What                                                                                             | Copied from                                                   | License                                           |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- | ------------------------------------------------- |
| The text of `/etc/mongod.conf` and `/usr/lib/systemd/system/mongod.service`                      | mongodb-org-server-9.0.9-1.el9.x86_64.rpm                     | SSPL v1, MongoDB, Inc.                            |
| Names, versions, sizes, file lists, install scripts and descriptions of the mongodb-org packages | MongoDB's RHEL 9 yum repository and the packages' RPM headers | SSPL v1, MongoDB, Inc.                            |
| The same for mongodb-database-tools                                                              | The same repository                                           | Apache 2.0                                        |
| The same for mongodb-mongosh                                                                     | The same repository                                           | Apache 2.0 and proprietary, as the package states |

The lab copies these files so that a simulated install shows exactly what a real one does. If you redistribute them, follow the package's license.
