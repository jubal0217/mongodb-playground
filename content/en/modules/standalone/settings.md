---
summary: How mongod reads its settings file, how to ask a running server what it uses, and where to look when it doesn't start.
lab: mongod-conf
follows: [conf-file, conf-running, conf-set-slow]
---

# The settings file

One file, `/etc/mongod.conf`, decides where mongod keeps its data, who can reach it and what it logs. This lesson explains how the file is built, how to see which settings a server uses, and how to find a mistake in it.

## Sections and settings

The file is [YAML](docs:configuration-options). A name at the start of a line opens a section, and the settings of that section are indented under it. The docs and the error messages put the two together: `net.port` is the setting `port` in the section `net`.

A `#` starts a comment. The package's file ends with the names of sections it doesn't use, such as `#security:`. To use one, take the `#` away and write the settings under it. mongod doesn't accept a section without settings.

A setting that isn't in the file has a default value. You can leave it out, and most servers need only a few.

```terminal mongod-conf
#title: Sections in use, and names for later
cat /etc/mongod.conf
#only: systemLog: | storage: | net: | port: | bindIp: | #security: | #operationProfiling: | #replication:
```

| Section              | What it is about                                   |
| -------------------- | -------------------------------------------------- |
| `systemLog`          | The log: where it goes, and how much is in it      |
| `storage`            | The data directory and the storage engine          |
| `net`                | The port, the addresses, and encrypted connections |
| `security`           | Access control, and the key members share          |
| `operationProfiling` | Which operations count as slow                     |
| `replication`        | The name of the replica set                        |

## The file and the running server

mongod reads the file once, when it starts. A later change waits there until the next start. If nobody restarts mongod after a change, the file and the server disagree, and the next restart can bring a surprise.

To see what a running mongod uses, ask it. In the answer of `getCmdLineOpts`, `argv` is the command that started it, and `parsed` has the settings it read. What isn't in `parsed` has its default value.

Some values can change while mongod runs. These are its [parameters](docs:conf-parameters), which you set with `setParameter`. Such a change is gone after a restart, unless it is in the file too.

```terminal mongod-conf
#title: The file has the new port, and mongod still uses the old one
#after: change-port
cat /etc/mongod.conf
#only: port:
mongosh
#only: Connecting to
db.adminCommand( { getCmdLineOpts: 1 } )
#only: argv: | net:
```

## The port and the addresses

`net.port` is the port mongod listens on, and `net.bindIp` lists the addresses. The package sets `127.0.0.1`, which only programs on the same server can reach. [The lesson on replica sets](lesson:replica-set/prepare) shows what to change so that others can connect.

A new port concerns more than the file. Every client must name it, as `mongosh --port` does. The firewall must let it through when clients are on other machines. SELinux must allow it as well: RHEL's rules let mongod use 27017 to 27019 and 28017 to 28019, and for any other port you [add a rule](docs:selinux-customize).

```terminal mongod-conf
#title: After the change to port 27018
#after: restart
mongosh
#only: Error
mongosh --port 27018
#only: Connecting to
```

## Slow operations

When an operation takes longer than a limit, mongod writes it to the log, with the whole command and how long each part took. The limit is [`slowOpThresholdMs`](docs:conf-profiling-options), and it is 100 milliseconds unless you set another. When a program that uses the database gets slow, [these lines](docs:conf-slow-operations-log) are the first place to look.

A higher limit keeps the log short. With a lower one you find more, and mongod writes more.

The same section has `mode`, which turns on the profiler. The profiler keeps slow operations in a collection, where you can query them. That costs time and space, and it is off by default.

```terminal mongod-conf
#title: The threshold in the running server
#after: restart
mongosh --port 27018
#only: Connecting to
db.adminCommand( { getCmdLineOpts: 1 } )
#only: operationProfiling:
```

## When mongod doesn't start

After a mistake in the file, `systemctl restart` prints nothing. It starts the program and doesn't wait to see whether it keeps running. `systemctl status` shows `failed`, and the reason is in the system's journal, because mongod stopped before it opened its own log.

mongod names the first mistake it finds and stops there. Correct that one, start it again, and read the journal once more.

When the settings are fine and mongod still stops, the reason is in its own log, near the end. Two examples are a data directory it can't write to and a port that another program uses.

```terminal mongod-conf
#title: The setting port was misspelled
#after: make-a-typo
sudo journalctl -u mongod -n 6
#only: Unrecognized | Main process | Failed
```

| The journal says                         | What to look for                                                 |
| ---------------------------------------- | ---------------------------------------------------------------- |
| `Unrecognized option`                    | A misspelled name, or a setting under the wrong section          |
| `Error parsing YAML config file`         | A tab, a missing space after `:`, or lines that don't line up    |
| `Error parsing option "net.port" as int` | A word where a number belongs                                    |
| `duplicate key`                          | The same setting twice, often because its section is there twice |
| `expects either 'enabled' or 'disabled'` | `true`, `yes` or `Enabled` as the value of `authorization`       |
