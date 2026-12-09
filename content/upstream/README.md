# Files from MongoDB's packages

`mongodb-org-9.0.json` has the parts of MongoDB's RPM packages for RHEL 9 that the simulator uses:

- the packages, versions, sizes and dependencies, from MongoDB's yum repository metadata
- each package's file list and install scripts, read from the RPM headers
- the GPG key's ID, user ID and fingerprint
- the text of two files the server package installs: `/etc/mongod.conf` and `/usr/lib/systemd/system/mongod.service`

Nothing in it was typed by hand. It was built from the downloaded packages and metadata on the date in `retrieved`, and the `sources` field gives their URLs and sha256 checksums. The tests check that each copied file still matches its sha256.

When MongoDB publishes a new 9.0 release, this file has to be rebuilt from the new packages.

## License

These files are not under the repository's MIT license or LICENSE-content. They keep the license of the package they came from, and docs/licensing.md lists them.
