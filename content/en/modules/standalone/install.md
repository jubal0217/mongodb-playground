---
summary: What the packages put on a server, what the service does with it, and what mongosh tells you when you first connect.
lab: install
follows: [install-mongodb-org, community-packages]
---

# Install MongoDB

The lab has the commands. This lesson explains what they leave on the server: which files you get, which of them you will change later, and how to read what mongod tells you.

## The repository file

yum installs only from the repositories it knows, and a new RHEL server knows none that has MongoDB. This file adds one.

`baseurl` is the address of the packages. In it, `redhat/9` is the RHEL release, `9.0` is the MongoDB release, and yum fills in `$basearch` with the server's processor type, `x86_64` here. With `gpgcheck=1`, yum checks the signature of every package against the key at `gpgkey`. It imports that key during the first install.

```docs configure-repository
/etc/yum.repos.d/mongodb-org-9.0.repo
```

```terminal install
#title: yum without the repository file
sudo yum install -y mongodb-org
#only: Unable to find
```

> Docs note: The [install page](docs:configure-repository) opens on its RHEL 10 tab, where the address has `redhat/10`. With that address on RHEL 9, yum finds the packages and then refuses them, because they need a newer version of the system's C library. Choose the RHEL 9 tab before you copy.

## What yum installs

You ask for one package and get eight. `mongodb-org` holds no files. It only names the packages that belong together, so that one command installs them all.

You can install single packages too. A server that runs only mongod needs `mongodb-org-server`, and a laptop from which you connect needs only `mongodb-mongosh`.

Some Linux distributions have their own package, called `mongodb`. MongoDB doesn't maintain it, and it [conflicts with the official ones](docs:distribution-packages).

| Package                                                    | What is in it                                                                      |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `mongodb-org`, `mongodb-org-database`, `mongodb-org-tools` | No files. They pull in the others.                                                 |
| `mongodb-org-server`                                       | `mongod`, its settings file, its systemd service, and the data and log directories |
| `mongodb-org-mongos`                                       | `mongos`, the router of a sharded cluster                                          |
| `mongodb-mongosh`                                          | `mongosh`, the shell                                                               |
| `mongodb-database-tools`                                   | `mongodump`, `mongorestore`, `mongoimport`, `mongoexport` and four more            |
| `mongodb-org-database-tools-extra`                         | `install_compass`, a script                                                        |

## The files to know

You will come back to three places: the settings in `/etc/mongod.conf`, the data in `/var/lib/mongo`, and the log in `/var/log/mongodb/mongod.log`.

mongod runs as the user `mongod`, not as root, and that user owns both directories. If you move the data somewhere else, the new directory has to belong to `mongod` as well, and SELinux has to allow it.

The settings file is [YAML](docs:configuration-options), so the indentation matters: `port` belongs to `net` because it is indented under it. Indent with spaces, because YAML doesn't allow tabs. mongod reads the file once, when it starts.

```terminal install
#title: Who owns the data and the log
#after: install-mongodb
ls -ld /var/lib/mongo /var/log/mongodb
```

```terminal install
#title: The settings that matter first
#after: install-mongodb
cat /etc/mongod.conf
#only: systemLog: | path: | storage: | dbPath: | net: | port: | bindIp:
```

## When you need the SELinux policy

File permissions say which user may open a file. SELinux adds rules for programs, so it can keep mongod away from a file or a port that its user may use. RHEL 9 enforces these rules by default.

MongoDB's policy has the rules for a mongod with the default settings. It [covers mongod only](docs:selinux-policy-coverage), not mongos or mongosh. The install page calls this step optional, but the security checklist asks for the policy on every server that uses SELinux.

```terminal install
#title: SELinux on a new RHEL 9 server
#after: install-mongodb
getenforce
```

> Docs note: The docs disagree about custom settings. The [policy's own page](docs:selinux-supported-configuration) first says that the policy can't be used when you change the port or one of the paths. Further down, it shows how to [add a port](docs:selinux-customize) to the policy. The [security checklist](docs:checklist-selinux) says that with such changes you must configure the policy. The lab keeps the default settings, where all of them agree.

## The service, before and after you start it

`systemctl status` answers two questions. The `Loaded` line says whether the service starts when the server boots, and the `Active` line whether it runs now. Right after the install it is `enabled` but `inactive`: it would start at the next boot, and it isn't running yet.

Once it runs, `Main PID` is the number of the process. The full output ends with the newest lines from the system's journal. Read those first when mongod doesn't start, and then the end of mongod's own log.

```terminal install
#title: After the install
#after: install-mongodb
systemctl status mongod
```

```terminal install
#title: After systemctl start
#after: start-mongod
systemctl status mongod
#only: mongod.service - | Loaded: | Active: | Main PID: | └─
```

> Docs note: The [docs' sample output](docs:verify-mongod-running) doesn't look like this on RHEL 9: the service has another description there, and its file another path. The sample for [starting at boot](docs:enable-mongod-on-boot) shows systemd creating a link. On RHEL 9 the package creates that link during the install, so there is nothing left to do or to print.

## What mongosh tells you

The first lines say where mongosh connected to, and the versions of both programs. Then come the warnings that mongod gave when it started. At the end mongosh shows the prompt `test>`, which names the database you are in.

The first warning is the important one. Access control is off, so anyone who can connect can read and change everything. For now, only programs on this server can connect. Before you change `bindIp` on a real server, [turn access control on](docs:enable-access-control).

The others are about the operating system's memory settings. [MongoDB 8.0 and later](docs:transparent-hugepages) run better with other values than RHEL's defaults. You can leave them alone while you learn, and set them on a production server.

```terminal install
#title: The first connection
#after: start-mongod
mongosh
#only: Connecting to | Using M | startup warnings | Access control | sysfsFile
```
