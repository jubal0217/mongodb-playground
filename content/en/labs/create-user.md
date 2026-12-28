# Create a user and turn on access control

## Goal

Make MongoDB ask who you are: create a user administrator, turn on access control, and add a user who may do less.

## Step order

The steps follow the docs' SCRAM tutorial up to its last step, and then the page "Create a User". Between the two, you try the server without a login. The last step tries something the second user may not do.

## Simplified in the lab

- The tutorial starts mongod by hand with `--auth`. Here it runs as a service, so access control goes in `/etc/mongod.conf`, as the tutorial also shows.
- The lab keeps no password. For each user it saves a random number and a key made from the password, as MongoDB does, in this browser only.
- A password typed inside a command stays on the screen, and the lab saves the screen. Type passwords only where mongosh asks for them.
- The lab acts out what the built-in roles allow for the commands it knows. You can't make roles of your own.
- Output follows the real tools. Some numbers in it, such as times and IDs, are made up.
- The browser saves the lab after each command. If you close or reload the page while a command still shows its output, that command isn't saved.

## Built

MongoDB asks for a login, and each user gets only what its roles allow.

## Try next

Log in as myUserAdmin and give myTester the role `readWrite` on `reporting` with `db.grantRolesToUser()`. Then try the last step again.

## Steps

### who-may-do-what

Right now everyone who can connect may read and change everything.

#### Why

A new mongod has no users and doesn't ask for any. It listens on the server itself only, which limits who can connect. Turn on access control before you change `bindIp`.

### connect

Connect to mongod.

#### Why

You can create the first user before or after you turn on access control. Before is easier: nothing is locked yet.

### create-admin

Create a user who may manage other users, and choose a password when mongosh asks.

#### Why

A user belongs to the database it was created in, here `admin`, and logs in there. The role `userAdminAnyDatabase` lets it create users and give them roles.

`passwordPrompt()` keeps the password off the screen and out of the shell's history. Don't use one you have elsewhere. The lab doesn't keep the password itself, only a scrambled form of it in your browser, as MongoDB does on a real server.

### shut-down

Stop mongod from inside mongosh.

#### Why

This is a clean stop: mongod finishes what it does and writes its data to disk. mongosh reports that the connection closed, which is what you want here.

### turn-on-access-control

Set `authorization` to `enabled` in `/etc/mongod.conf`.

#### Why

`enabled` is the only word that turns it on. With `true`, mongod doesn't start. The setting belongs to `security`, so it is indented under it.

### start-again

Start mongod with the new setting.

#### Why

From now on, a client that doesn't log in can still connect, but it can't do anything.

### without-a-login

Connect as before, and ask for the list of databases.

#### Why

Look at the line "Using MongoDB" too: mongod doesn't even tell its version now. "requires authentication" means that you didn't log in. It isn't a problem with the user or its roles.

### log-in

Connect again, this time as `myUserAdmin`.

#### Why

`-u` names the user, and `-p` without a password makes mongosh ask for it. `--authenticationDatabase` says where the user was created. With the wrong database there, the right password fails too, with the same message.

### create-tester

Create a second user, who may change one database and only read another.

#### Why

Give each person and each program a user of its own, with only the roles it needs. `myTester` was created in `test`, but it also has a role in `reporting`: the database a user logs in to doesn't limit its rights.

Choose another password than the first one. As before, the lab keeps only a scrambled form of it.

### log-in-tester

Leave mongosh, and connect as `myTester`.

#### Why

To change users, leave mongosh and start it again. This user logs in to `test`, because it was created there.

### insert

Add a document to a collection in `test`.

#### Why

The role `readWrite` on `test` allows this. MongoDB creates the collection `foo` with the first document.

### past-the-roles

Go to `reporting`, and try the same there.

#### Why

`myTester` has only `read` here, so MongoDB answers "not authorized". Compare it with the message you got without a login: this time MongoDB knows who you are, and says no.
