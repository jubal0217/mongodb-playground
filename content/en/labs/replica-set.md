# Deploy a replica set

## Goal

Turn three servers that already run MongoDB 9.0 into one replica set, `rs0`, with a primary and two secondaries.

## Step order

The steps follow the docs' tutorial on deploying a replica set: its advice on hostnames and firewalls first, then its five numbered steps. The connection test comes from the docs' page on troubleshooting replica sets. Setting each server's hostname isn't in the docs.

Set up one server completely before you go to the next. No step needs the other servers until the connection test.

## Lab only

- The set has no access control, as in the tutorial. The docs' security checklist says to turn it on, and to have the members authenticate to each other too.
- The docs say to let in only MongoDB's port, and only from inside your deployment. The lab's firewall also lets in ssh and a few other services, and it doesn't limit outgoing traffic.

## Simplified in the lab

- The servers come with MongoDB installed and firewalld running. Red Hat's cloud image leaves firewalld out.
- A command that takes minutes on a real server shows its output in about three seconds. The lab's own clock moves on by the full time.
- The terminal has no text editor. Files are changed with `tee` and `sed`.
- Output follows the real tools. Some numbers in it, such as times, sizes and process IDs, are made up.
- A lab lives in this page. Reloading or closing the page ends it.

## Built

Your replica set `rs0` runs on three servers.

## Try next

Stop mongod on the primary with `sudo systemctl stop mongod`. Then run `rs.status()` on another member to see which one took over.

## Steps

### set-hostname

Give this server the name it has in the tutorial.

#### Why

The members will know each other by these names. The docs say to use hostnames instead of IP addresses, so that a new address doesn't mean a new configuration.

### name-resolution

Add the names and addresses of all three members to `/etc/hosts`.

#### Why

Every member has to find the others by name. The docs leave the choice between DNS and `/etc/hosts`, and the lab has no DNS server.

`tee -a` adds the lines to the end of the file. Without `-a`, it would replace everything in it.

### firewall

Open port 27017 to the other members, and to nobody else.

#### Why

The docs say to allow traffic only on MongoDB's port, and only from inside your deployment. Here firewalld's internal zone does that: the lab's subnet belongs to the zone, and the port is open in it.

`--permanent` saves a rule without using it yet. `--reload` puts the saved rules to work.

### replica-set-name

Name the replica set `rs0` in `/etc/mongod.conf`.

#### Why

Every member needs the same `replSetName`. mongod reads the file only when it starts, so the name does nothing until the restart.

The docs show the lines to put in the file. The lab's terminal has no editor, so `sed` makes the change.

### bind-ip

Have mongod listen on this server's hostname as well as on localhost.

#### Why

mongod listens on localhost only until you change `bindIp`, so the other members can't reach it. Keep localhost in the list: mongosh on this server connects there.

The docs warn you to secure a server before it listens on a public address. The lab's addresses are private.

### restart

Restart mongod so that it reads the new settings.

#### Why

The tutorial starts mongod by hand with `--config`. On these servers it runs as a service, so a restart does the same. Afterwards the server's card says that port 27017 is open to members.

### test-connections

From this server, connect to each of the other members. Type `exit` to leave each mongosh.

#### Why

Every member has to reach every other one, and the docs say to test each pair in both directions. If a connection fails, check the firewall, `bindIp` and mongod on the server you were connecting to.

### connect

On mongodb0, open mongosh.

#### Why

The tutorial runs the rest of its commands on member 0. Without options, mongosh connects to the mongod on its own server.

### initiate

Create the replica set from its three members.

#### Why

Run `rs.initiate()` once, on one member only. That member passes the configuration on to the others. They then elect a primary, which takes about ten seconds.

### view-config

Print the configuration of the set.

#### Why

It lists the three members, with their votes and priorities. The settings you didn't give have their default values.

### ensure-primary

Find out which member is the primary.

#### Why

Only the primary takes writes. In the output, `stateStr` should be `PRIMARY` for one member and `SECONDARY` for the other two. If none is primary yet, wait a few seconds and run the command again.

### no-access-control

Anyone who can reach port 27017 on these servers can read and change the data.

#### Why

The tutorial leaves access control off, and so does the lab. Never run a replica set like this in production. The docs' security checklist says to turn on access control, and to have the members of a replica set authenticate to each other.
