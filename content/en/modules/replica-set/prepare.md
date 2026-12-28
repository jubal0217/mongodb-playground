---
summary: Names, the firewall and two settings, and how to tell from an error which of them is wrong.
lab: replica-set
follows: [rs-hostnames, rs-set-replsetname, rs-test-connections]
---

# Get three servers ready

The servers of a replica set must know each other by name, reach each other on port 27017, and use the same name for the set. This lesson explains the settings behind that, and how to find out which one is wrong.

## Names

A member is known by its name and port, such as `mongodb1.example.net:27017`. The set's configuration stores that name. The other members use it to connect, and so does every program that connects to the set, so all of them must be able to look it up.

Usually DNS does this. The lab has no DNS server, so each server gets the three names in `/etc/hosts`. RHEL reads that file before it asks DNS. When a name is on two lines, programs normally try the address on the first one. If a name leads to the wrong server, look for an older line above yours.

```terminal replica-set
#title: The three names
#after: name-resolution
cat /etc/hosts
```

> Docs note: The docs say to use hostnames and not IP addresses. The [tutorial](docs:rs-hostnames) says that a member with only an IP address doesn't start, and the [page on mongod's settings](docs:rs-bindip-reference) says that `rs.initiate()` rejects it. Both sentences come with advice on split horizon DNS, where a member has one name inside its network and another one outside. In a test with a plain set, MongoDB 9.0.9 did neither: the set accepted three IP addresses, and a member started again after a restart. Use names anyway. Then you don't have to change the set when an address changes.

## A port that is open to some

firewalld puts every connection in a zone, and that zone's rules apply to it. You can give a zone a [network interface, a range of addresses](docs:firewalld-zones), or both. When a connection fits two zones, firewalld uses the one with its address range.

In the lab, the zone `internal` has the range `10.0.0.0/24`, the lab's own network, and 27017 is open there. The zone `public` has the interface `eth0`. It gets the connections from everywhere else, and there the port is closed. The docs ask you to let only [clients you trust](docs:checklist-network) reach MongoDB's port. Here that means every machine in `10.0.0.0/24`.

firewalld has two sets of rules: the ones it uses now, and the permanent ones it loads when it starts. A rule you add with `--permanent` does nothing until you reload.

```terminal replica-set
#title: The zone for the other members
#after: firewall
sudo firewall-cmd --zone=internal --list-all
#only: internal | sources: | services: | ports: 27017
```

## Two settings

`replSetName` is the same on every member. With it, mongod waits to join a set of that name, and it refuses to join any other.

`bindIp` is different on each. It lists the addresses that mongod listens on, so it names this server and never the others. Who may connect is up to the firewall and access control.

After the restart, `ss` shows the result. mongod listens on two addresses: localhost, for mongosh on this server, and the one the other members use.

```docs rs-set-replsetname
/etc/mongod.conf
```

```terminal replica-set
#title: mongod listens on two addresses
#after: restart
ss -tln
#only: State | 27017
```

## Which part is wrong

Test each connection with mongosh before you start the set, in [both directions](docs:rs-test-connections). When one fails, the last line of the output says how far it got.

`ECONNREFUSED` means that something answered, and said no. Usually nothing listens on that address: mongod is stopped, or its `bindIp` has another address. `EHOSTUNREACH` usually means that the other server's firewall turned you away. A server on the same network that is switched off gives the same error, so check that first.

The time it takes is a clue too. A refused connection fails at once. With `EHOSTUNREACH`, mongosh keeps trying for [30 seconds](docs:connection-server-selection) before it gives up.

| Error                      | What happened                                                    | Where to look                                                                             |
| -------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `ENOTFOUND` or `EAI_AGAIN` | This server can't look up the name.                              | `/etc/hosts` on this server, or its DNS                                                   |
| `EHOSTUNREACH`             | A firewall turned you away, or the server is off.                | Whether the server is on. Then its firewall: the zone, the port, and whether you reloaded |
| `ECONNREFUSED`             | You got an answer, and it was no. Usually nothing listens there. | `bindIp` on that server, and whether mongod runs and was restarted                        |
| `timed out`                | No answer came back.                                             | The address, and any firewall that drops connections: on that server or on the way to it  |

```terminal replica-set
#title: The firewall step was skipped on mongodb1
#after: restart
#without: firewall on mongodb1
mongosh --host mongodb1.example.net --port 27017
#only: Error
```

```terminal replica-set
#title: The bindIp step was skipped on mongodb1
#after: restart
#without: bind-ip on mongodb1
mongosh --host mongodb1.example.net --port 27017
#only: Error
```
