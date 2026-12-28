# Change the settings in mongod.conf

## Goal

Change two of mongod's settings, check that they work, and find out what a typo in the file does.

## Step order

The docs have no tutorial for this, so the lab puts sections of several pages in order: the configuration pages for the file and its settings, and the systemd page for the restart and the log. The typo is the lab's own idea.

## Lab only

The step "Make a typo on purpose" breaks a setting that worked. The docs don't ask for that. On a real server, a mistake like this one keeps MongoDB down until someone finds it.

## Simplified in the lab

- Text editors such as vi don't work in the lab yet. The settings are changed with `sed`.
- The new port and the new threshold work as settings. The lab has no slow operations, so none are logged.
- Output follows the real tools. Some numbers in it, such as times and process IDs, are made up.
- The browser saves the lab after each command. If you close or reload the page while a command still shows its output, that command isn't saved.

## Built

mongod runs with the settings you gave it.

## Try next

Set `systemLog.verbosity` to 1, restart, and compare how much mongod writes to its log.

## Steps

### where-settings-are

mongod reads its settings from one file, `/etc/mongod.conf`, each time it starts.

#### Why

The package installs this file, and the service starts mongod with `-f /etc/mongod.conf`. What you change in the file does nothing until the next start.

### view-file

Look at the settings the package came with.

#### Why

The file is YAML: a section such as `net:` stands at the start of a line, and its settings are indented under it. A line that starts with `#` is a comment, so the sections at the end are only names to fill in later.

### view-running

Open mongosh and ask mongod which settings it started with.

#### Why

The file says what mongod will do at the next start. `getCmdLineOpts` says what the running mongod does now. When the two differ, someone changed the file and didn't restart.

### change-port

Change the port from 27017 to 27018.

#### Why

A port is easy to check, because mongosh can't connect on the old one any more. You need another port when two programs would share one. RHEL's SELinux rules allow mongod the ports 27017 to 27019, so 27018 works without more changes.

### add-setting

Tell mongod to log operations that take longer than 200 milliseconds.

#### Why

`operationProfiling` is only a comment in the file. The command takes the `#` away and adds the setting under it, two spaces in. mongod logs slow operations by itself, and 100 milliseconds is the limit it starts with.

### restart

Restart mongod, so that it reads the file again.

#### Why

A restart closes every connection. On a server that others use, collect your changes and choose a quiet moment.

### check-settings

Connect on the new port, and ask for the settings once more.

#### Why

Without `--port`, mongosh tries 27017 and gets "connection refused". Compare the answer with the first one: `net` has the new port, and `operationProfiling` is there now.

### make-a-typo

Turn `port` into `prot` in the file, and restart.

#### Why

Do this once where it costs nothing. Watch what the restart prints: nothing at all, although mongod didn't start.

### find-the-reason

Read what mongod said when it tried to start.

#### Why

mongod stopped before it opened its own log file, so the reason is in the system's journal. The line that starts with "Unrecognized option" names the setting it doesn't know. Always look here first when a restart after a change goes wrong.

### put-it-right

Correct the typo, and restart.

#### Why

mongod checks the whole file before it starts and stops at the first mistake it finds. If it still doesn't start, read the journal again: there may be a second one.
