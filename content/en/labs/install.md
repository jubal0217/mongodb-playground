# Install MongoDB Community on RHEL 9

## Goal

Install MongoDB Community 9.0 on one RHEL 9 server, start it, and connect to it with mongosh.

## Step order

The steps follow the docs' install page for Linux from top to bottom, with its yum and RHEL 9 tabs. Three of them are only for reading. The SELinux steps are optional and have a page of their own in the docs.

## Simplified in the lab

- A command that takes minutes on a real server shows its output in about three seconds. The lab's own clock moves on by the full time.
- The terminal has no text editor. Files are written with `printf`, `tee` and `sed`.
- Output follows the real tools. Some numbers in it, such as times, sizes and process IDs, are made up.
- A lab lives in this page. Reloading or closing the page ends it.

## Built

MongoDB 9.0 runs on your RHEL 9 server.

## Steps

### check-platform

This server runs RHEL 9.8 on an x86_64 processor, and MongoDB Community 9.0 supports both.

#### Why

MongoDB builds packages for a fixed list of Linux releases and processor types. The install page has a tab for each release, and it opens on RHEL 10, so choose the RHEL 9 tab when you follow it.

### about-this-task

A new mongod accepts connections from its own server only, and it wants a high limit on open files.

#### Why

The package sets `bindIp` to `127.0.0.1`, so nothing outside the server can connect until you change it. mongod also warns at startup when it may open fewer than 64,000 files. The package's systemd service sets that limit for you.

### configure-repository

Create the repository file, with the text from the docs' RHEL 9 tab.

#### Why

RHEL's own repositories don't have MongoDB. This file tells yum where the 9.0 packages are and which key signs them.

The docs have you paste the text into an editor. The lab's terminal has none, so `printf` writes the same text. It goes through `sudo tee` because only root can write to `/etc`.

### install-mongodb

Install the `mongodb-org` package with yum.

#### Why

`mongodb-org` pulls in the packages you need: the server, mongos, mongosh and the database tools. With `-y`, yum doesn't stop to ask.

### default-directories

On RHEL, MongoDB keeps its data in `/var/lib/mongo` and its log in `/var/log/mongodb`.

#### Why

Both paths are set in `/etc/mongod.conf`, which mongod reads when it starts. It runs as the `mongod` user, so that user must be able to write to both directories.

### selinux-enforcement

Check whether SELinux is enforcing its policies on this server.

#### Why

SELinux limits which files and ports a program may use, whatever the file permissions say. RHEL 9 enforces it by default, so `getenforce` prints `Enforcing`.

### selinux-prerequisites

Install the packages that the policy needs for its build.

#### Why

MongoDB publishes its SELinux policy as source code, so you build it on the server. git downloads it, make runs the build, and the other packages hold SELinux's own build tools.

### selinux-download

Clone MongoDB's policy into your home directory.

#### Why

The policy covers mongod installed from packages with its default settings. The docs say you can't use it with a custom port, data directory, log path or PID file path.

### selinux-build

Go into the new directory and build the policy.

#### Why

`make` compiles the rules into one policy file. Nothing changes in SELinux until you install it.

### selinux-apply

Install the policy you built.

#### Why

This loads the policy into SELinux and gives MongoDB's files the labels it expects. Both need root.

### verify-installation

Check which version of mongod you installed.

#### Why

The version should start with 9.0. The docs' sample shows 9.0.4. yum installs the newest 9.0 release in the repository, so yours can be higher.

### start-mongod

Start the mongod service.

#### Why

Installing the package doesn't start MongoDB. systemd runs it for you, as the `mongod` user and with the limits from the service file. The command prints nothing when it works.

### verify-mongod-running

Check that the service is running.

#### Why

`systemctl start` can print nothing even when mongod stops a moment later. Look for `active (running)` in the status. If it failed, the lines at the end say why.

### enable-on-boot

Have mongod start when the server boots.

#### Why

The package already did this when you installed it, so the step is done and the command prints nothing. You need it on a server where someone has turned the service off.

### connect

Open mongosh, MongoDB's shell.

#### Why

Without options, mongosh connects to `localhost` on port 27017, where a new mongod listens.

### check-server-status

In mongosh, ask the server for its status.

#### Why

`serverStatus` reports on the running mongod. `none: 1` leaves out its long sections, so you see the short part: the host, the version and how long it has been up. `ok: 1` means the command worked.
