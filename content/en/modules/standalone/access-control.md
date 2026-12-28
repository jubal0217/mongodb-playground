---
summary: Where a user belongs, what MongoDB keeps of a password, what the built-in roles allow, and how to read a refusal.
lab: create-user
follows: [user-access-control, user-create-admin, user-create-tester]
---

# Users, passwords and roles

A new mongod lets everyone who can connect do everything. Access control changes that with two questions: who are you, and may you do this? This lesson explains how MongoDB answers them.

## Two questions, two errors

The first question is about the login. Without one, mongod still accepts the connection, and then refuses nearly every command with `requires authentication`.

The second question comes with each command. mongod looks at the roles of the user, and answers `not authorized` when none of them allows it. The rest of that message names the database and the command, which tells you what role is missing.

Keep the two apart when you look for a mistake. After the first error, check how the program logs in. After the second, the login is fine, and the roles need a change.

```terminal create-user
#title: No login
#after: start-again
mongosh --port 27017
#only: Using MongoDB
show dbs
```

```terminal create-user
#title: A login without the right role
#after: insert
use reporting
db.foo.insertOne( { x: 1, y: 1 } )
```

## The database a user belongs to

A user is created in one database, and logs in there. That is its [authentication database](docs:user-authentication-database), and it is part of the user's name: `myTester` in `test` and `myTester` in `admin` are two users with two passwords.

It doesn't limit what the user may do. Roles name their own database, so a user of `test` can have a role in `reporting`. MongoDB [stores all users](docs:user-stored) in the `admin` database, whichever one they belong to.

Many people create every user in `admin`, so that all of them log in the same way. If you do that, `admin` is the right `--authenticationDatabase` for everyone.

```terminal create-user
#title: One user with roles in two databases
#after: create-tester
db.getUsers()
```

## What MongoDB keeps of a password

MongoDB doesn't store the password. It takes a random number, the salt, and computes two keys from the salt and the password in thousands of rounds. Someone who steals the stored keys has to try passwords one by one, and each try is slow. The salt is different for each user, so two users with the same password have different keys.

This method is called [SCRAM](docs:user-scram-features). The login uses it as well: mongosh proves that it knows the password without sending it, and mongod proves that it knows the user. The data that follows is not hidden. For that you need [TLS](docs:user-tls), which encrypts the connection.

`passwordPrompt()` protects the password on your side. A password inside a command stays on the screen, and it can end up in the history of the shell. The lab treats passwords the same way: it keeps a salt and a key in your browser, and never the answer you type at the prompt.

```docs user-create-admin
In mongosh, in the admin database
```

## What the roles allow

A role is a list of actions on a database, and a user can have several. MongoDB comes with roles for the usual jobs, and you can make your own. Give each program its own user, with the roles it needs and no others.

Be careful with the roles that manage users. `userAdminAnyDatabase` doesn't let a user read data, but such a user can give itself any other role. The docs call it [effectively a superuser](docs:user-superuser-roles), and you should guard its password like one.

| Role                   | What it allows                                                     |
| ---------------------- | ------------------------------------------------------------------ |
| `read`                 | Read the data of one database                                      |
| `readWrite`            | Read and change the data of one database                           |
| `dbAdmin`              | Manage indexes and statistics of one database                      |
| `userAdmin`            | Manage users and roles of one database                             |
| `readWriteAnyDatabase` | Read and change the data of all databases but `local` and `config` |
| `userAdminAnyDatabase` | Manage users and roles of the same databases                       |
| `clusterMonitor`       | Read the server's status, for monitoring tools                     |
| `root`                 | Everything                                                         |

## Turning it on

`security.authorization` takes effect when mongod starts. Create the first user before that, or right after: as long as there is no user, a connection from the server itself may create one. This is the [localhost exception](docs:user-localhost-exception), and it ends with the first user. That user must be able to create others, or nobody can.

The members of a replica set also have to prove to each other who they are. A mongod with `replSetName` and `authorization` needs a [key file](docs:rs-keyfile) too, and doesn't start without one.

```docs user-set-authorization
/etc/mongod.conf
```

> Docs note: The page on [configuring mongod](docs:conf-security) says that `true` turns the setting on. Only `enabled` and `disabled` [work](docs:user-authorization-values), in small letters. With any other word, mongod 9.0 doesn't start.

## When a login fails

MongoDB answers a failed login with `Authentication failed.` and nothing else. The name, the password or the authentication database can be wrong, and the client isn't told which. Otherwise a stranger could find out which names exist.

Check the authentication database first, because it is the one people forget. Without the option, mongosh uses the database in the address, or `admin` if there is none.

mongod's log says more, to someone who may read it on the server: the user, the database, where the connection came from, and the reason.

```terminal create-user
#title: The right name and database, and a wrong password
#after: start-again
mongosh --port 27017 --authenticationDatabase "admin" -u "myUserAdmin" -p
#password: not this one
#only: Enter password | Error
```
