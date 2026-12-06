# 0010. No recordings of a real RHEL machine

Status: Accepted

Date: 2026-12-06

## Context

Recording command output on a real RHEL machine would need a Red Hat account, a registry token and an activation key. That is more than a practice lab needs. Recordings of a Rocky Linux 9.8 machine were used to check the simulator earlier, but they no longer exist and they were never RHEL.

## Decision

Make no recordings of a real RHEL machine. The simulator follows the real tools' formats and Red Hat's published sources instead: the osbuild image definition for the RHEL 9 KVM Guest Image (packages, disk layout, what it leaves out), the UBI 9.8 files (`os-release`, `redhat-release`), and the source code of subscription-manager, cloud-init and cockpit.

## Consequences

Estimates such as download sizes and times are marked in the code, and the About page says the output is illustrative. Contributors who find a difference from a real machine can file a sim fidelity issue with proof.
