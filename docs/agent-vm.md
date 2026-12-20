# Offline Linux VM pool

The VM option runs coding tools, checks, and shell hooks on Apple silicon using
[Apple Virtualization](https://developer.apple.com/documentation/virtualization/virtualize-linux-on-a-mac)
and [vfkit](https://github.com/crc-org/vfkit/blob/v0.6.4/doc/usage.md).
Each lease boots a separate guest with its own kernel instance and boot ID.
The IDE and daemon share two coding slots and a third slot reserved for fresh
verification and hooks. A verifier can start even when both coding slots are full.

## Prepare this Mac

Use Apple silicon macOS with hardware virtualization and Docker Desktop installed
in Applications. The installer copies its ARM64 LinuxKit kernel. The Docker
engine can stay stopped. From the Martyn checkout, run

```sh
node scripts/setup-agent-vm.mjs
```

The script fetches the signed vfkit executable, Alpine BusyBox and musl, and
CPython 3.13 from pinned, checksum-checked archives. macOS tar makes a read-only
boot ISO. The image, cached downloads, and slot locks live in
`.build/agent-vm`. To use another private directory, set the same absolute
`MARTYN_VM_HOME` for setup and the app or daemon. Keep that directory under
your control. The manifest checks for local file changes and assumes a trusted
installation. Rerun setup after changing guest code or updating the installed
kernel. The runtime never downloads dependencies.

## Run a task

Select isolated coding and the VM backend on a Git project with a commit.
Use BusyBox shell commands or Python standard-library checks, for example
`python3 -m unittest discover`. The guest also supports persistent Python cells.
The image has no Node, compiler toolchain or project dependencies. For tasks
that need those, use the Docker backend with a suitable local image.

Each guest gets 2 virtual CPUs, 768 MiB RAM, a 128 MiB temporary workspace,
and 64 MiB of scratch space. It has no virtual network card, host directory
mounts, or writable boot disk. A private virtio-vsock channel carries bounded
requests and results. Commands run as UID 65532. The shared
[sandbox controls](../source/electron-main/nullwright/agentSandbox.ts) filter
committed source, validate returned text archives and require approval before
applying the reviewed diff. A fresh verification guest receives the replayed
patch. A hook receives only its JSON event in an empty workspace.

Cancellation tears down the guest. The host and guest both enforce a two-hour
maximum lease. Slot locks are macOS file-descriptor locks that are released on
process death. Use an idle pool for this opt-in integration test

```sh
MARTYN_VM_TEST=1 node --test tests/agent-vm.test.mjs
```

The test uses a temporary Git project, verifies distinct guest boot IDs, checks
concurrent and cancelled leases, and exercises review, replay, and hook isolation.
