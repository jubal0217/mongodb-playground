# Tune RHEL 9 for MongoDB

## Goal

Change the settings of the operating system that MongoDB's docs ask for, and restart the server to see that they stay.

## Step order

The first steps follow the docs' TCMalloc page from its service file to its TuneD profile. The settings after it come from the production notes and the operations checklist. The restart at the end is the only way to see which settings last.

## Simplified in the lab

- The lab's server is a small virtual machine with one disk. The docs ask for a file system of its own for the data, mounted with `noatime`.
- The settings have no effect on speed here. The lab shows how to make them, check them and keep them.
- A restart takes a few seconds. A real server needs a minute or more.
- The disk, the clock and the limits show made-up values in the format of the real tools.
- The browser saves the lab after each command. If you close or reload the page while a command still shows its output, that command isn't saved.

## Built

The server keeps MongoDB's settings after a restart.

## Try next

Set something only for now, for example `sudo sysctl -w vm.max_map_count=131060`. Restart the server, and look at the value again.

## Steps

### startup-warnings

Connect to mongod and read the warnings it shows.

#### Why

mongod looks at the operating system each time it starts. Two of the warnings are about memory settings under `/sys/kernel/mm`. This lab deals with them. The one about access control has a lab of its own.

### huge-pages-service

Create the service file, with the text from the docs.

#### Why

Linux can hand out memory in pages of 2 MB instead of 4 KB. MongoDB 8.0 and later work best when it does, and older versions work worse. These settings are gone after a restart, so a small service makes them again at each boot, before mongod starts.

### start-service

Have systemd read the new file, and start the service.

#### Why

systemd doesn't look at a new file by itself, so `daemon-reload` comes first. The service writes four values and ends. That is why its status says `inactive` afterwards.

### check-huge-pages

Print the four values.

#### Why

For the first two, the kernel lists every choice and puts the current one in brackets: `[always]` and `[defer+madvise]`. The other two are `0` and `1`. The docs' sample shows only the values.

### service-at-boot

Enable the service.

#### Why

`start` runs it once, and `enable` runs it at every boot. You nearly always want both.

### tuned-profile

See which TuneD profile is active, and write one of your own that builds on it.

#### Why

TuneD is a service on RHEL that sets kernel options, and it can undo what you set by hand. On this server it uses `virtual-guest`. Your profile includes that one and adds that huge pages stay on.

### read-ahead

Add a read-ahead of 32 sectors to your profile.

#### Why

Linux reads more from the disk than a program asks for, because the next part is often needed too. MongoDB jumps around in its files, so most of that is wasted. The docs recommend 8 to 32 sectors, and `virtual-guest` sets 8192. The `s` in the file stands for sectors of 512 bytes.

### use-profile

Switch TuneD to your profile, and check the read-ahead.

#### Why

TuneD puts back what the old profile changed, and applies the new one. It uses this profile at every boot from now on. If you edit the file later, switch to the profile again.

### swappiness

Set `vm.swappiness` to 1 in `/etc/sysctl.conf`, and apply the file.

#### Why

Swapping moves memory to the disk, which slows MongoDB down. With 1, Linux does it only to avoid running out of memory. `sysctl -p` applies the file now, and the server reads it at each boot.

### keepalive

Set the TCP keepalive to 120 seconds in the same file, and apply it.

#### Why

A connection that is idle for a long time can be dropped by a firewall or a load balancer on the way. With this setting, Linux checks an idle connection after two minutes. Its default is two hours, and mongod waits five minutes at most for its own. A running mongod picks it up when it restarts.

### file-system

See which file system holds MongoDB's data.

#### Why

Look for `xfs` under `FSTYPE`. The docs strongly recommend it, and RHEL uses it by default. `relatime` under `OPTIONS` means that reading a file sometimes writes to the disk. The docs prefer `noatime`.

### disk-scheduler

See how Linux orders the requests to the disk.

#### Why

The scheduler in brackets is the one in use. The docs recommend `none` for a virtual machine and for SSDs, because the layers below order the requests themselves.

### limits

See how many files and processes mongod may open.

#### Why

Every connection takes open files, and so does every collection and index. The docs ask for 64000 open files and 64000 processes. MongoDB's package sets both in its service file, so there is nothing to change.

### clock

See whether the server's clock follows a time server.

#### Why

The members of a replica set and of a sharded cluster need clocks that agree. `Leap status: Normal` and a small `System time` mean that chrony keeps this one right. RHEL starts chrony by default.

### restart-server

Restart the server, and log in again.

#### Why

A setting that worked today can be gone after the next restart, and that is often weeks later. Test it now, while you still remember what you changed.

### what-stayed

Print the values again, and connect to mongod.

#### Why

The values are the ones you set, and mongod started after the service. Compare its warnings with the first time: the ones about memory are gone.
