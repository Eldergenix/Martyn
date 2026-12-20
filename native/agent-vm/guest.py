"""Runs inside a single Linux VM. Only the supervisor owns the host channel."""

import ctypes
import json
import os
import resource
import selectors
import signal
import socket
import struct
import subprocess
import sys
import tempfile
import traceback

OUTPUT = 16_000
ARCHIVE = 80 * 1024 * 1024
HEADER = struct.Struct("!cI")
UNPRIVILEGED = dict(cwd="/work", user=65532, group=65532, extra_groups=[], start_new_session=True)


def connect():
    # The musl Python build lacks the AF_VSOCK constant and sockaddr_vm handling.
    # Linux AF_VSOCK=40, VMADDR_CID_HOST=2. vfkit exposes one private port.
    sock = socket.socket(40, socket.SOCK_STREAM)
    address = struct.pack("=HHII4x", 40, 0, 7373, 2)
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.connect(sock.fileno(), address, len(address)) != 0:
        raise OSError(ctypes.get_errno(), "Guest channel unavailable")
    return sock


def execute(argv, limit=OUTPUT, stdin=subprocess.DEVNULL):
    # Drain both streams to the process exit even when the displayed output is capped.
    out, err, clipped = bytearray(), bytearray(), False
    with subprocess.Popen(argv, stdin=stdin, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, **UNPRIVILEGED) as child, selectors.DefaultSelector() as events:
        events.register(child.stdout, selectors.EVENT_READ, (out, limit))
        events.register(child.stderr, selectors.EVENT_READ, (err, OUTPUT))
        while events.get_map():
            for stream, _ in events.select():
                part = os.read(stream.fd, 65536)
                if not part:
                    events.unregister(stream.fileobj)
                    continue
                buf, cap = stream.data
                left = cap - len(buf)
                buf.extend(part[:left])
                clipped |= len(part) > left
        status = child.wait()
    return status if status >= 0 else 128 - status, out, err, clipped


def files():
    command = ["tar", "-cf", "-"]
    for name in (".[!./]*", "node_modules", "__pycache__", "dist", "build", "coverage"):
        command.append("--exclude=" + name)
    code, data, err, clipped = execute(command + ["."], ARCHIVE)
    if code or clipped or err:
        raise ValueError("Could not export a complete archive from the VM. " + err[:300].decode(errors="replace"))
    return data


def python_cell(child, code):
    # Cell output and the marker are untrusted. Only a separate exec can report an exit.
    token = os.urandom(16).hex()
    marker = token.encode() + b"\n"
    child.stdin.write(json.dumps([token, code.decode()]).encode() + b"\n")
    child.stdin.flush()
    data = bytearray()
    while True:
        line = child.stdout.readline(65536)
        if not line:
            raise RuntimeError("The Python kernel stopped.")
        if line == marker:
            return data
        data.extend(line[:OUTPUT - len(data)])


def supervise(channel):
    resource.setrlimit(resource.RLIMIT_NPROC, (128, 128))
    resource.setrlimit(resource.RLIMIT_NOFILE, (512, 512))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    signal.alarm(7200)
    stream = channel.makefile("rb")
    kernel = None
    with open("/proc/sys/kernel/random/boot_id", "rb") as boot:
        result = boot.read().strip()
    while True:
        channel.sendall(HEADER.pack(b"R", len(result)))
        channel.sendall(result)
        header = stream.read(HEADER.size)
        if not header:
            return
        kind, size = HEADER.unpack(header)
        if size > ARCHIVE:
            raise ValueError("Oversized command")
        payload = stream.read(size)
        if len(payload) != size:
            raise EOFError("Incomplete frame")
        if kind == b"S":
            subprocess.run(["tar", "-xf", "-"], input=payload, check=True, **UNPRIVILEGED)
            result = b""
        elif kind == b"D":
            result = files()
        elif kind in (b"X", b"H"):
            if kind == b"H":
                command, event = json.loads(payload)
                with tempfile.TemporaryFile() as source:
                    source.write(event.encode())
                    source.seek(0)
                    code, out, err, clipped = execute(["/bin/sh", "-c", command], stdin=source)
            else:
                code, out, err, clipped = execute(json.loads(payload))
            result = json.dumps(dict(exitCode=code, stdout=out.decode(errors="replace"),
                                     stderr=err.decode(errors="replace"), truncated=clipped)).encode()
        elif kind == b"P":
            if kernel is None:
                kernel = subprocess.Popen([sys.executable, "-IBu", __file__, "cell"], stdin=subprocess.PIPE,
                                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, **UNPRIVILEGED)
            result = python_cell(kernel, payload)
        else:
            raise ValueError("Unknown VM operation")


def repl():
    scope = {"__name__": "__main__"}
    for row in sys.stdin:
        token, code = json.loads(row)
        try:
            exec(compile(code, "<cell>", "exec"), scope)
        except BaseException:
            traceback.print_exc()
        print("\n" + token, flush=True)


if __name__ == "__main__":
    if sys.argv[1:] == ["cell"]:
        repl()
    else:
        with connect() as channel:
            try:
                supervise(channel)
            except Exception as error:
                message = str(error).encode()[:1024]
                channel.sendall(HEADER.pack(b"E", len(message)) + message)
