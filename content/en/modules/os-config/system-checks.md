---
summary: What to check for the disk, the limits, the network and the clock, and which changes are still there after a restart.
lab: os-config
follows: [os-checklist, os-checklist-read-ahead, os-ulimit-values]
---

# Disk, limits, network and clock

The docs have a long checklist for a production server. On RHEL 9 much of it is right from the start. This lesson explains what to change, what only to check, and how to make a change last.

## Read-ahead

When a program reads from the disk, Linux reads some more and keeps it, in case the program wants the next part. That helps with large files that are read from start to end. MongoDB reads small pieces from many places, so the extra data is mostly thrown away, and takes the room of data it needs.

The setting counts in sectors of 512 bytes. The docs recommend [8 to 32 sectors](docs:os-checklist-read-ahead), which is 4 to 16 KB. RHEL's `virtual-guest` profile sets 8192 sectors, or 4 MB. If you change the value with `blockdev`, it is gone after a restart, so the lab puts it in its TuneD profile.

```terminal os-config
#title: With RHEL's own profile
sudo blockdev --getra /dev/vda
```

```terminal os-config
#title: With the lab's profile
#after: use-profile
sudo blockdev --getra /dev/vda
```

## File system and scheduler

MongoDB's docs strongly recommend [XFS](docs:os-file-system) for the data. RHEL uses it by default, and `findmnt` shows it. A server with a lot of work should have a disk of its own for the data, mounted with `noatime`. Then Linux doesn't note the time each time a file is read.

The scheduler decides in which order requests go to the disk. For a virtual machine and for fast disks the docs recommend [`none`](docs:os-scheduler), and the layer that knows the hardware puts them in order. `mq-deadline` is for spinning disks.

```terminal os-config
#title: The data is on XFS
findmnt -T /var/lib/mongo
```

```terminal os-config
#title: The scheduler in brackets is in use
cat /sys/block/vda/queue/scheduler
```

## Limits

Linux limits how many files and processes a program may have. For mongod, a network connection counts as an open file too. When it reaches the limit, new clients can't connect. The docs want [64000 for both](docs:os-ulimit-values), and mongod warns you when it may open fewer files.

`ulimit` in your terminal shows the limits of your shell. The service has its own, which come from its service file. MongoDB's package sets them there. Look at the running process to be sure.

If you start mongod by hand, it gets the limits of your shell, and these are often much lower.

```terminal os-config
#title: Your shell and mongod have different limits
ulimit -n
cat /proc/$(pidof mongod)/limits
#only: Limit | Max processes | Max open files
```

## Idle connections

Between a program and its database there is often a firewall or a load balancer. Many of them forget a connection that nobody uses for some minutes, and tell neither side. The next request then waits for an answer that never comes.

Keepalive prevents this. Linux sends a small packet on an idle connection now and then. By default the first one goes after 7200 seconds, which is two hours. The docs recommend [120 seconds](docs:os-keepalive), on the servers and on the machines of the clients.

For its own connections, mongod never waits longer than [300 seconds](docs:os-keepalive-cap), whatever Linux says. A running mongod keeps the value it started with, so restart it after a change.

```terminal os-config
#title: The default of two hours
sysctl vm.swappiness net.ipv4.tcp_keepalive_time
#only: keepalive
```

## The clock

The members of a replica set and of a sharded cluster compare times with each other. When their clocks drift apart, the docs warn of [wrong behavior](docs:os-clock) in what depends on time. Every server should follow a time server.

RHEL uses chrony for this, and it runs from the start. In its answer, `System time` is how far the clock is off. `Leap status` should be `Normal`. If it says `Not synchronised`, chrony has no time server that answers.

```terminal os-config
#title: A clock that is right
chronyc tracking
#only: Reference ID | System time | Leap status
```

## What a restart takes away

Most settings have two sides: the value the kernel uses now, and a file that is read at boot. A command that changes only the first one works at once, and is forgotten at the next restart. Someone finds out weeks later.

After you set up a server, restart it once and look at the values again.

| What you did                                   | Now | After a restart |
| ---------------------------------------------- | --- | --------------- |
| `echo` into a file under `/sys` or `/proc/sys` | Yes | No              |
| `sudo sysctl -w`                               | Yes | No              |
| A line in `/etc/sysctl.conf`                   | No  | Yes             |
| The same line, and then `sudo sysctl -p`       | Yes | Yes             |
| `sudo systemctl start`                         | Yes | No              |
| `sudo systemctl enable`                        | No  | Yes             |
| `sudo tuned-adm profile`                       | Yes | Yes             |

```terminal os-config
#title: A value that was set only for now
sudo sysctl -w net.ipv4.tcp_keepalive_time=120
sudo reboot
ssh cloud-user@10.0.0.10
sysctl vm.swappiness net.ipv4.tcp_keepalive_time
```
