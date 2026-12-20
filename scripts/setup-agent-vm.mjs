// Explicit, developer-invoked setup. No package manager, root privileges, VM network,
// Docker daemon or signed artifact creation is involved in a launch.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const home = process.env.MARTYN_VM_HOME || join(root, ".build", "agent-vm");
const downloads = join(home, "downloads");
const guest = join(root, "native", "agent-vm");
const kernel = "/Applications/Docker.app/Contents/Resources/linuxkit/kernel";
if (process.platform !== "darwin" || process.arch !== "arm64" || !isAbsolute(home))
  throw new Error("VM setup needs Apple silicon macOS and an absolute MARTYN_VM_HOME.");
if (execFileSync("/usr/sbin/sysctl", ["-n", "kern.hv_support"], { encoding: "utf8" }).trim() !== "1")
  throw new Error("Hardware virtualization is unavailable.");
await mkdir(downloads, { recursive: true, mode: 0o700 });
const temp = await mkdtemp(join(home, ".setup-"));
const iso = join(temp, "root");
const digest = async file => createHash("sha256").update(await readFile(file)).digest("hex");

async function download(name, url, expected) {
  const file = join(downloads, name);
  if (await digest(file).catch(() => "") !== expected) {
    const partial = join(temp, name + ".download");
    execFileSync("/usr/bin/curl", ["-q", "--proto", "=https", "--proto-redir", "=https",
      "--fail", "--silent", "--show-error", "--location", "--max-time", "180", "--output", partial, url]);
    if (await digest(partial) !== expected) throw new Error("Unexpected checksum for " + name);
    await rename(partial, file);
  }
  return file;
}

try {
  // Use the locally installed arm64 LinuxKit kernel with built-in virtio-vsock support.
  await copyFile(kernel, join(temp, "kernel"));
  const vfkit = await download("vfkit", "https://github.com/crc-org/vfkit/releases/download/v0.6.4/vfkit",
    "0ed83fc8ca7aa708598835480dba1362406aa7cd1dab3b27464eb76327d9652d");
  await copyFile(vfkit, join(temp, "vfkit"));
  await chmod(join(temp, "vfkit"), 0o500);
  execFileSync("/usr/bin/codesign", ["--verify", "--strict", join(temp, "vfkit")]);
  const alpine = await download("alpine.tgz",
    "https://dl-cdn.alpinelinux.org/alpine/v3.23/releases/aarch64/alpine-minirootfs-3.23.8-aarch64.tar.gz",
    "3f1bd6811370264cc363bb991ff15ac67621b239ea6e25ff2eb22af3d0641473");
  const python = await download("python.tgz",
    "https://github.com/astral-sh/python-build-standalone/releases/download/20261215/cpython-3.13.18%2B20261215-aarch64-unknown-linux-musl-install_only_stripped.tar.gz",
    "4e693dc43ad086c61369faea8cb04d71fd146bf0b1b886a65f74ad26910046a8");
  await mkdir(iso);
  for (const dir of ["dev", "etc", "proc", "sys", "tmp", "tools", "work"]) await mkdir(join(iso, dir));
  execFileSync("/usr/bin/tar", ["-xf", alpine, "./bin/busybox", "./bin/sh", "./lib/ld-musl-aarch64.so.1"], { cwd: iso });
  execFileSync("/usr/bin/tar", ["-xf", python], { cwd: iso });
  await writeFile(join(iso, "etc/passwd"), "root:x:0:0:root:/:/bin/sh\nagent:x:65532:65532:agent:/tmp:/bin/sh\n");
  await writeFile(join(iso, "etc/group"), "root:x:0:\nagent:x:65532:\n");
  for (const name of ["init", "guest.py"]) await copyFile(join(guest, name), join(iso, name));
  await chmod(join(iso, "init"), 0o755);
  execFileSync("/usr/bin/tar", ["-cf", join(temp, "guest.iso"), "--format=iso9660", "--uid", "0", "--gid", "0",
    "--no-xattrs", "--no-mac-metadata", "."], { cwd: iso });
  // vfkit requires an initrd path even when LinuxKit boots directly from a read-only block device.
  await writeFile(join(temp, "empty.cpio"), execFileSync("/usr/bin/cpio", ["-o", "--format=newc"],
    { input: "", stdio: ["pipe", "pipe", "ignore"] }));
  const hashes = {};
  for (const name of ["vfkit", "kernel", "guest.iso", "empty.cpio"]) {
    hashes[name] = await digest(join(temp, name));
    await rename(join(temp, name), join(home, name));
  }
  await writeFile(join(temp, "vm.json"), JSON.stringify({ version: 1, hashes }));
  await rename(join(temp, "vm.json"), join(home, "vm.json"));
  console.log("Prepared a private Martyn Linux VM image in " + home);
} finally {
  await rm(temp, { recursive: true, force: true });
}
