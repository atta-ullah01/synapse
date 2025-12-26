# ADR-03: Execution Sandbox Isolation Tradeoffs & Concurrency Backpressure

## 1. Threat Model

Executing untrusted user code creates four primary risks:
1. Infinite compute loops (`while (true) {}`) pinning CPU threads.
2. Process-tree escapes / fork bombs (`:(){ :|:& };:`) surviving single-PID kills.
3. Host environment credential exfiltration (`DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`).
4. Memory / log flooding (`while(1) print("A"*10000)` exhausting Node heap).

## 2. Driver Architecture & Security Tier Matrix (`SANDBOX_DRIVER=auto|docker|local|piston`)

| Driver | Boundary Mechanism | Security Tradeoff | Best Deployment Fit |
| :--- | :--- | :--- | :--- |
| **Firecracker / gVisor MicroVM** *(Cloud target)* | Hardware KVM or user-space syscall trap | Needs `/dev/kvm` / nested virt; ~125ms cold boot | Multi-tenant SaaS hosting untrusted internet traffic |
| **`DockerSandboxDriver`** (`synapse-sandbox:latest`) | Linux namespaces, cgroups v2, non-root `10001:10001`, `--network=none`, `--read-only`, `--cap-drop=ALL`, `--pids-limit=64` | Requires Docker socket / daemon access; container cold boot ~350–700ms | Default self-hosted production setup (`auto` when `synapse-sandbox:latest` exists) |
| **`LocalSubprocessDriver`** | Temp workdir + scrubbed `env` + `python3 -I` + POSIX `detached: true` PGID `SIGKILL` (`-pid`) | Shares host kernel & UID — no filesystem namespace or network isolation | Local zero-Docker dev & fast CI fallback (`131ms` for 8 parallel Node jobs) |
| **`PistonDriver`** | External HTTP v2 adapter | Network latency + single-point SaaS availability outage (`404`/`429`) | Optional remote offload only |

### Container Hardening Specifics (`DockerSandboxDriver.js` + `sandbox/Dockerfile`)
- Base image `alpine:3.21` running under unprivileged UID/GID `10001:10001` (`sandbox`).
- Forwards `stdin` (`-i`) while stripping all outbound/inbound networking (`--network=none`).
- Mounts user code strictly read-only (`-v <tmpDir>:/workspace:ro`), disables rootfs writes (`--read-only`), sets `/tmp:rw,noexec,nosuid,size=16m`, and isolates compiled binary scratch inside `/build:rw,exec,nosuid,nodev,size=32m`.
- Enforces `--cap-drop=ALL`, `--security-opt=no-new-privileges:true`, `--pids-limit=64`, `--memory=128m`, `--memory-swap=128m`, `--cpus=0.5`.

## 3. Bounded Queue Backpressure & Stream Memory Capping

- **Bounded Semaphore (`ExecutionQueue.js`):** Caps parallel workers (`maxConcurrent=4`) and queued waiters (`maxQueue=20`). Burst traffic exceeding capacity fails fast with HTTP `503 SANDBOX_OVERLOADED` + `Retry-After: 2`, protecting the backend from fork starvation and OOM.
- **`CappedOutputBuffer` (`outputBuffer.js`):** Caps accumulated `stdout`/`stderr` at `64 KB` (`SANDBOX_MAX_OUTPUT_BYTES=65536`) and flags truncation explicitly in UI output.
- **Compile vs Run Separation:** C++ (`g++`) and Java (`javac`) execute a separate compile stage and report compiler diagnostics distinct from runtime output.
- **Process-Group Reaping (`spawnProcess.js`):** Spawns jobs in an isolated PGID (`detached: true`) and sends `process.kill(-child.pid, 'SIGKILL')` on timeout (`3000ms`), guaranteeing descendant trees are terminated cleanly.

## 4. Production Worker Decoupling Path

Because HTTP/WebSocket handlers and CPU-bound sandbox processes shouldn't contend for the same host CPU scheduler at scale, the `runner` / `ExecutionQueue` interface is intentionally kept behind a stateless request boundary (`createSandboxRunner`) so execution can be moved out-of-process to dedicated worker nodes subscribed via a Redis Stream (`XREADGROUP`) without altering REST or frontend contracts.
