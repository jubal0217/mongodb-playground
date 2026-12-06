# 0009. RHEL 9.8 as the lab operating system

Status: Accepted

Date: 2026-12-06

## Context

The lab first simulated Rocky Linux 9.8. More workplaces run Red Hat Enterprise Linux (RHEL), and Rocky is rebuilt from RHEL's sources, so MongoDB's install and deploy steps stay the same. MongoDB 9.0 supports RHEL 8, 9 and 10 on x86_64. Red Hat released 9.9 on 2026-11-10, but only even-numbered minor releases such as 9.8 can get Extended Update Support. The MongoDB SELinux policy README still covers RHEL 7, 8 and 9 only.

## Decision

The lab simulates RHEL 9.8, built on Red Hat's KVM Guest Image. The servers are registered with Red Hat, as they would be at work, so dnf lists Red Hat's BaseOS and AppStream repositories. The login user is cloud-user, with sudo. The docs say to disable direct SSH root access, so the lab never logs in as root.

## Consequences

Learners see the prompt `[cloud-user@mongodb0 ~]$`, "Red Hat Enterprise Linux 9.8 (Plow)" in `/etc/os-release`, and a cockpit line above the last login. Module titles do not name the operating system, the first mention on a page uses the full name, and there are no Red Hat logos. The README carries a Red Hat trademark notice. RHEL 10 is not used.
