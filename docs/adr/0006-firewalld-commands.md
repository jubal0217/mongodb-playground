# 0006. firewalld commands for the firewall step

Status: Accepted

Date: 2026-12-06

## Context

RHEL 9 runs firewalld. The MongoDB docs show only iptables. Following the docs' iptables commands would mean removing firewalld, installing iptables-services (which the docs do not mention) and using a pattern written for app-server traffic. That adds more deviations from the docs.

## Decision

Use firewalld. The lab adds the lab subnet as a source of the internal zone and opens port 27017 there. That takes three commands, sourced from the firewalld documentation, each shown with the "Not in docs" icon. This meets the deploy tutorial's rule that packets are allowed only on the default MongoDB port and only from within the deployment, for port 27017.

## Consequences

The internal zone still allows its default services (ssh and others) from the subnet, and outgoing traffic is not limited. The step carries a "Lab only" note that says so.
