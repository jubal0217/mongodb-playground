# Files from MongoDB

`mongodb-org-9.0.json` has the parts of MongoDB's RPM packages for RHEL 9 that the simulator uses:

- the packages, versions, sizes and dependencies, from MongoDB's yum repository metadata
- each package's file list and install scripts, read from the RPM headers
- the GPG key's ID, user ID and fingerprint
- the text of two files the server package installs: `/etc/mongod.conf` and `/usr/lib/systemd/system/mongod.service`

Nothing in it was typed by hand. It was built from the downloaded packages and metadata on the date in `retrieved`, and the `sources` field gives their URLs and sha256 checksums. The tests check that each copied file still matches its sha256.

When MongoDB publishes a new 9.0 release, this file has to be rebuilt from the new packages.

`mongodb-selinux.json` is MongoDB's SELinux policy, which the install page has you clone and build. It holds every file of github.com/mongodb/mongodb-selinux at one commit, each with its sha256, plus what `git clone` printed for that commit. The file also gives the commit and the date of the copy.

## License

These files are not under the repository's MIT license or LICENSE-content. Each keeps the license of the package or repository it came from (SSPL v1 for the server package, GPL v2 or later for the SELinux policy), and docs/licensing.md lists them all.
