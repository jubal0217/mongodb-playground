---
summary: Why MongoDB wants large memory pages and little swapping, what sets these values on RHEL 9, and why there are two places.
lab: os-config
follows: [os-thp, os-tuned-active, os-swappiness]
---

# Memory

MongoDB keeps the data it uses most in memory. Two settings of Linux have a large part in how well that works: the size of the memory pages, and how early the system starts to swap.

## Large pages

Linux hands out memory in pages of 4 KB, and the processor has to look up where each page is. A database with many gigabytes in memory has millions of them. With transparent huge pages, Linux joins small pages into one of 2 MB, and there is much less to look up.

MongoDB 8.0 brought a new version of its memory allocator, TCMalloc, that works best with these large pages. With MongoDB 7.0 and older it is the other way round, and the docs tell you to [turn them off](docs:os-thp-disable). Many guides on the web are about those versions, so look at the version before you follow one.

The docs have a [service file](docs:os-thp) that sets what MongoDB needs. mongod checks the values when it starts, and warns you in its log and in mongosh.

```terminal os-config
#title: The warnings of a new server
mongosh
#only: sysfsFile
```

## The four values

The docs ask for four values. Each has a file under `/sys` or `/proc`, which you read to see the value and write to change it. For `enabled` and `defrag`, the kernel lists every possible word and puts the current one in brackets.

On a new RHEL 9 server, `enabled` is right already and the other three are not. The two warnings of mongod are about `defrag` and `max_ptes_none`. mongosh shows only the message. The entry in mongod's log also names the file.

| Setting                | Value           | What it does                                             |
| ---------------------- | --------------- | -------------------------------------------------------- |
| `enabled`              | `always`        | Every program gets large pages when they are free        |
| `defrag`               | `defer+madvise` | Linux makes room for large pages in the background       |
| `max_ptes_none`        | `0`             | Linux joins small pages only when all of them are in use |
| `vm.overcommit_memory` | `1`             | Programs may reserve more memory than there is           |

```terminal os-config
#title: The values of a new server
cat /sys/kernel/mm/transparent_hugepage/enabled && cat /sys/kernel/mm/transparent_hugepage/defrag && cat /sys/kernel/mm/transparent_hugepage/khugepaged/max_ptes_none && cat /proc/sys/vm/overcommit_memory
```

> Docs note: The docs' [sample output](docs:os-thp-verify) shows only the words `always` and `defer+madvise`. The kernel prints the whole list with brackets, on RHEL 9 and elsewhere.

## A service that ends

What you write into these files is gone after a restart of the server. The service from the docs writes them again at each boot. Two lines in it matter most. `Before=mongod.service` makes mongod wait, because it looks at the values only when it starts. `Type=oneshot` says that the service does one thing and ends.

After its work the service isn't running any more, and its status is `inactive (dead)`. That is right for this type. The lines from the journal say how it went: `Finished` means that its command worked.

```terminal os-config
#title: Done, and not running
#after: service-at-boot
systemctl status enable-transparent-huge-pages
```

## TuneD sets some of them too

RHEL runs TuneD, a service that sets many kernel options at once for one purpose. Such a set is called a profile. TuneD chooses one for the machine it runs on. On a virtual machine that is `virtual-guest`. On a physical server, ask `tuned-adm active` which one you have.

If you change a value by hand that belongs to the profile, TuneD can change it back at the next boot. The docs therefore ask for a [profile of your own](docs:os-tuned-file). It takes everything from the one you had, with `include`, and adds what MongoDB needs. When a new RHEL version improves the original profile, yours follows.

```terminal os-config
#title: The profile RHEL chose
tuned-adm active
```

```docs os-tuned-file
/etc/tuned/virtual-guest-thp/tuned.conf
```

## Swapping

When memory gets short, Linux can move pages to the disk. A database that waits for its own memory to come back from the disk is very slow. `vm.swappiness` says how readily Linux does this: the higher the number, the sooner. RHEL starts with 60, and the profile `virtual-guest` sets 30.

The docs recommend `1` or `0`. With `1`, Linux swaps only when it would run out of memory otherwise. With `0` it waits even longer, and may stop a program to get memory. That program can be mongod, because it uses the most. The lab uses `1`.

```docs os-swappiness
/etc/sysctl.conf
```

> Docs note: The [production notes](docs:os-swappiness) give a range from 0 to 100 and say that `0` turns swapping off. RHEL 9's kernel takes up to 200, and with `0` it still swaps when memory is almost gone.

> Docs note: The production notes also ask you to set `vm.force_cgroup_v2_swappiness` on RHEL. RHEL 9 has no such setting. They also tell you to put `vm.swappiness` into your TuneD profile. On RHEL 9, TuneD reads `/etc/sysctl.conf` after its profile, so the line there is enough.
