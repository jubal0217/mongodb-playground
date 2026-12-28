---
summary: What rs.initiate() sets off, what rs.conf() and rs.status() tell you, and what happens when the primary stops.
lab: replica-set
follows: [rs-initiate, rs-status-output, rs-member-states]
---

# Start the set and check it

One command turns three separate servers into a replica set. After that, two others tell you about it: the configuration says how the set should be, and the status says how it is.

## What rs.initiate() sets off

The member where you run it first asks the others whether they can join. If all of them can, it saves the configuration, and the others get it from there. Then they elect a primary.

You can follow this in the prompt, which names the set and the state of your member. At first it says `secondary`. No member is primary yet, so `db.hello().primary` prints nothing. About ten seconds later the election is over. mongosh changes the prompt only after a command, or when you press Enter.

```terminal replica-set
#title: From three servers to one set
#after: connect
rs.initiate( { _id : "rs0", members: [ { _id: 0, host: "mongodb0.example.net:27017" }, { _id: 1, host: "mongodb1.example.net:27017" }, { _id: 2, host: "mongodb2.example.net:27017" } ] })
#only: ok: 1
db.hello().primary
#wait: 12
#enter
db.hello().primary
```

## When it says no

If one member doesn't answer, mongod creates no set at all. Correct the mistake, and run the same command again.

The error is long, but you need only two parts of it. The middle names the member that failed, here `mongodb1`. The end, after the last `caused by`, says why. The reasons are the same as in the [last lesson](lesson:replica-set/prepare), but the words are different. `Connection refused` usually means a wrong `bindIp` or a stopped mongod. `No route to host` usually means the firewall, or a server that is off.

An error without `caused by` is about the name of the set. `not running using replication` means that the member has no `replSetName`, or wasn't restarted after it got one. `Our set name did not match` means that it has another name.

```terminal replica-set
#title: The bindIp step was skipped on mongodb1
#after: restart
#without: bind-ip on mongodb1
mongosh
#only: Using MongoDB
rs.initiate( { _id : "rs0", members: [ { _id: 0, host: "mongodb0.example.net:27017" }, { _id: 1, host: "mongodb1.example.net:27017" }, { _id: 2, host: "mongodb2.example.net:27017" } ] })
```

## rs.conf(): how the set should be

Every member has a copy of this [configuration](docs:rs-configuration-fields). `version` goes up when you change it.

Two fields decide elections. A member with `votes: 1` takes part in them. `priority` says how much the set prefers a member as its primary, and a member with priority 0 never becomes one. Here all three are equal, so any of them can win.

```terminal replica-set
#title: Three equal members
#after: ensure-primary
rs.conf()
#only: _id: | version: | host: | priority: | votes:
```

## rs.status(): how the set is

This is what one member knows about the others from their heartbeats. The output is long, so start with `stateStr`. A healthy set has one `PRIMARY`, and all the others are `SECONDARY`.

`health` is 1 for a member that answers and 0 for one that doesn't. `syncSourceHost` is the member it copies from, which can also be another secondary. For the primary it is empty.

| State                     | What the member is doing                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `PRIMARY`                 | Taking the writes.                                                                                           |
| `SECONDARY`               | Copying the changes, and ready to take over.                                                                 |
| `STARTUP2`                | Joining: it copies all the data first.                                                                       |
| `RECOVERING`              | Can't be read from. This is often short, but a member that fell too far behind stays here until you help it. |
| `(not reachable/healthy)` | Not answering the member you asked.                                                                          |

```terminal replica-set
#title: The lines to read first
#after: ensure-primary
rs.status()
#only: name: | health: | stateStr: | syncSourceHost: 'm
```

## When the primary stops

On `mongodb0` you stop mongod with `systemctl`, and before it goes, it hands over to another member. After a crash nobody hands over, and the others wait [ten seconds](docs:replication-failover) before they vote.

Start mongod on `mongodb0` again, and it comes back as a secondary and copies what it missed.

A program finds the new primary by itself if its connection string lists the members and has the [name of the set](docs:connection-replica-set), as in `?replicaSet=rs0`. If the string has only `mongodb0`, a program that starts while that server is down can't connect to the set.

```terminal replica-set
#title: mongodb1 takes over
#after: ensure-primary
exit
sudo systemctl stop mongod
#server: mongodb1
mongosh
#only: Using MongoDB
db.hello().primary
rs.status()
#only: name: | stateStr:
```

## Before you use one for real

The tutorial and the lab leave access control out. A real set needs two kinds: users have to log in, and the members have to prove to each other that they belong to the set. The docs have a [tutorial that uses a keyfile](docs:rs-keyfile) for the members. It also says that keyfiles are for testing and development, and that production should use certificates.

Give each member [its own machine](docs:rs-requirements), with a second power supply and a second network path in case one fails.

> Lab only: The lab's servers have no access control, so don't use their settings on a network that others can reach. The docs' [security checklist](docs:rs-security-checklist) starts with turning it on.
