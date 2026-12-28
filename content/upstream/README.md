# Files from MongoDB and RHEL

`mongodb-org-9.0.json` has the parts of MongoDB's RPM packages for RHEL 9 that the simulator uses:

- the packages, versions, sizes and dependencies, from MongoDB's yum repository metadata
- each package's file list and install scripts, read from the RPM headers
- the GPG key's ID, user ID and fingerprint
- the text of two files the server package installs: `/etc/mongod.conf` and `/usr/lib/systemd/system/mongod.service`

Nothing in it was typed by hand. It was built from the downloaded packages and metadata on the date in `retrieved`, and the `sources` field gives their URLs and sha256 checksums. The tests check that each copied file still matches its sha256.

When MongoDB publishes a new 9.0 release, this file has to be rebuilt from the new packages.

`mongodb-selinux.json` is MongoDB's SELinux policy, which the install page has you clone and build. It holds every file of github.com/mongodb/mongodb-selinux at one commit, each with its sha256, plus what `git clone` printed for that commit. The file also gives the commit and the date of the copy.

`firewalld.json` isn't from MongoDB. It holds files from RHEL 9's firewalld package, which the replica set lesson uses to open port 27017, copied from AlmaLinux 9's build of the same version. Each copied file comes with its sha256, and the JSON names the package and the RPM's checksum.

`tuned.json` has three files of TuneD, the service that sets kernel options on RHEL: its main settings, and the `virtual-guest` profile with the one it builds on. They come from the package RHEL 9.8 has, in AlmaLinux 9.8's build. It also lists the names and summaries of all the profiles in that package. Each file has its sha256.

`mongosh.json` holds the help text of mongosh 2.14.3, the MongoDB shell: what it prints for `--help`, `help` and `rs.help()`. The text comes from the mongodb-mongosh package in MongoDB's repository and matches the tagged source on GitHub.

## License

These files are not under the repository's MIT license or LICENSE-content. Each keeps the license of the package or repository it came from (SSPL v1 for the server package, GPL v2 or later for the SELinux policy, firewalld and TuneD, Apache 2.0 for mongosh's text), and docs/licensing.md lists them all.
