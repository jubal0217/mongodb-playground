---
summary: Which server takes the writes, how a new one is chosen when it fails, and why a set has three members.
lab: replica-set
follows: [replication-overview, election-heartbeats, fault-tolerance]
---

# What a replica set does

In a replica set, several servers each run a mongod, and all of them hold the same data. One of them can then fail, or stop for an update, while the database goes on.

## One primary, and copies that follow it

One member is the primary, and [every write goes to it](docs:replication-overview). It keeps a list of the changes it makes, the [oplog](docs:replica-set-oplog). The other members, the secondaries, copy that list and make the same changes to their own data.

They do this a moment after the primary, so what you read from a secondary can be slightly out of date. Programs [read from the primary](docs:replication-read-preference) unless you tell them otherwise.

```figure replica-set
A program sends its reads and writes to the primary, mongodb0. Here both secondaries, mongodb1 and mongodb2, copy the oplog from the primary. All three members send each other heartbeats.
```

## How a new primary is chosen

Each member [asks the others every two seconds](docs:election-heartbeats) whether they are still there. When the secondaries have heard nothing from the primary for ten seconds, one of them calls an election and asks the others for their votes. With the votes of a [majority](docs:election-voting-members), it is the new primary.

Until then nobody can write. A primary that you stop with `systemctl` hands over at once, so in that case there is no wait.

These times are part of the set's configuration, and `rs.conf()` prints them. You can change them. But with short times, a network that is slow for a moment can already cause an election.

| Time                                                                       | What happens                                          |
| -------------------------------------------------------------------------- | ----------------------------------------------------- |
| 0 seconds                                                                  | The primary stops answering.                          |
| up to 10 seconds                                                           | Its heartbeats are missing, and the secondaries wait. |
| after 10 seconds                                                           | One secondary calls an election.                      |
| [about 12 seconds](docs:replication-failover), or longer on a slow network | The new primary takes writes.                         |

```terminal replica-set
#title: The times in the configuration
#after: ensure-primary
rs.conf()
#only: heartbeatIntervalMillis | heartbeatTimeoutSecs | electionTimeoutMillis
```

## Why three members

A majority is more than half of all voting members, and members that are down count too. In a set of three that is two, so one may fail. A fourth member raises it to three, and the set can still lose only one. The numbers in the table are [from the docs](docs:fault-tolerance).

With two members, the set can't lose any. When one fails, the other has one vote of two, which isn't a majority. Then there is no primary, and nobody can write.

The docs recommend [three members that all hold data](docs:three-members). Put each of them on its own machine. Otherwise one broken machine can stop two members.

| Members | Majority | Members that can fail |
| ------- | -------- | --------------------- |
| 3       | 2        | 1                     |
| 4       | 3        | 1                     |
| 5       | 3        | 2                     |
| 6       | 4        | 2                     |

## When too few are left

Here both secondaries have stopped. The primary still works, but it sees only itself, so it [steps down](docs:election-network-partition) and becomes a secondary. It keeps its data and takes no more writes.

It can't know why the others are silent. They might be running on the other side of a broken network connection, where they can elect a primary of their own. If both kept taking writes, the set would have two versions of the data.

When one of the two comes back, there is a majority again, and the set elects a primary without your help.

```terminal replica-set
#title: One member of three is left
#after: ensure-primary
#server: mongodb1
sudo systemctl stop mongod
#server: mongodb2
sudo systemctl stop mongod
#wait: 15
#server: mongodb0
#enter
rs.status()
#only: name: | stateStr:
```
