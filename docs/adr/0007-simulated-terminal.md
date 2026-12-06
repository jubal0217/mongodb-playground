# 0007. Simulated terminal

Status: Accepted

Date: 2026-12-06

## Context

Three ways to give learners a Linux terminal were considered. A real machine per learner needs paid servers, abuse limits and a security review, and cannot run on Vercel. Linux inside the browser fails because mongod 9.0 needs 64-bit x86 with AVX, which in-browser emulators cannot run well enough today. A simulation keeps the lab free, private and quick.

## Decision

The terminal is simulated. Commands answer from the lab's state in the real tools' own formats. The RHEL text follows Red Hat's published RHEL 9.8 KVM Guest Image, with the lab's settings (2 vCPU, 4 GiB RAM, 20 GB disk) and the official MongoDB and mongosh packages. Commands that exist on RHEL 9 but are not simulated yet say so in one dim line. Commands that are not installed on the image, such as netstat, vim, nano, wget and lsof, give the real "command not found".

## Consequences

The lab runs entirely in the browser. Times and sizes are illustrative, and the About page says so. Output needs proof from a doc quote, the tool's own source or documentation, or Red Hat's published image data.
