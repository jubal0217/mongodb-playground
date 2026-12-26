---
summary: Names, the firewall and two settings, and how to tell from an error which of them is wrong.
follows: [rs-hostnames, rs-set-replsetname, rs-test-connections]
---

# Get three servers ready

The servers of a replica set must know each other by name, reach each other on port 27017, and use the same name for the set. This lesson explains the settings behind that, and how to find out which one is wrong.

## Names

A member is known by its name and port, such as `mongodb1.example.net:27017`. The set's configuration stores that name. The other members use it to connect, and so does every program that connects to the set, so all of them must be able to look it up.

Usually DNS does this. The lab has no DNS server, so each server gets the three names in `/etc/hosts`. RHEL reads that file before it asks DNS, and the first line with a name wins. If a name gives the wrong address, look for an older line above yours.

```terminal replica-set
#title: The three names
#after: name-resolution
cat /etc/hosts
```

> Docs note: The docs say to use hostnames and not IP addresses, but they don't agree on what happens otherwise. The [tutorial](docs:rs-hostnames) says that a member with only an IP address doesn't start. The [page on mongod's settings](docs:rs-bindip-reference) says that `rs.initiate()` rejects the address. We tried it with MongoDB 9.0.9: the set accepted three IP addresses, and the member we restarted came up again. Use names anyway. When an address changes, a name saves you from changing the set.

## A port that is open to some

firewalld puts every connection in a zone, and that zone's rules apply to it. A zone can belong to a [network interface or to a range of addresses](docs:firewalld-zones), and the range goes first.

Here the lab's own network, `10.0.0.0/24`, belongs to the zone `internal`, where 27017 is open. A connection from anywhere else belongs to `public`, the zone of the interface `eth0`, where it isn't. That is what the docs ask for: only [clients you trust](docs:checklist-network) reach MongoDB's port.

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

`ECONNREFUSED` means that most of it works. You reached the other server and its firewall let you in, but nothing listens on that address. `EHOSTUNREACH` means that its firewall turned you away.

The time it takes is a clue too. A refused connection fails at once. With the firewall closed, mongosh keeps trying for [30 seconds](docs:connection-server-selection) before it gives up.

| Error          | What happened                                                | Where to look                                             |
| -------------- | ------------------------------------------------------------ | --------------------------------------------------------- |
| `ENOTFOUND`    | This server doesn't know the name.                           | `/etc/hosts` on this server                               |
| `EHOSTUNREACH` | The other server's firewall turned you away.                 | The zone and its port there, and whether you reloaded     |
| `ECONNREFUSED` | You reached the server, but nothing listens on that address. | `bindIp` there, and whether mongod runs and was restarted |
| `timed out`    | Something dropped the connection without an answer.          | A firewall on the way to the server                       |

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
