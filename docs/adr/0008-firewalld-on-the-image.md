# 0008. firewalld on the lab image

Status: Accepted

Date: 2026-12-06

## Context

Red Hat's KVM Guest Image is the usual base for a RHEL cloud server. Its image definition leaves firewalld out, because cloud providers bring their own firewalls, and it has no swap. The replica set steps use firewalld (ADR 0006).

## Decision

The lab's servers came with firewalld added. One line in About, under Servers, says so. The replica set module needs no install step. Installing firewalld stays an optional step in the module that prepares the operating system, using `sudo dnf install -y firewalld` and `sudo systemctl enable --now firewalld`, each with the "Not in docs" icon. This works because the lab's servers are registered with Red Hat.

## Consequences

The firewall step starts from a working firewalld. Learners who want the full path can do the optional install step. A minimal ISO install was ruled out, because its disk uses LVM and swap and the lab has no published image data to check it against.
