"""Compare two local exports on identical warm requests. No user data is sent."""
import http.client
import json
import os
import signal
import socket
import statistics
import subprocess
import sys
import time

CHECKS = [
    ("Reply with only OK.", "ok"),
    ("What is 7 plus 5? Reply with only the number.", "12"),
    ("What is the capital of Italy? Reply with one word.", "rome"),
    ("What is 9 minus 2? Reply with only the number.", "7"),
    ("Reply with only the word blue.", "blue"),
]

# Independent work samples, never added to the lesson store. Check parsed
# answers instead of a model's own claims about whether it did the work.
TASKS = [
    ("monitor", "A status monitor lists added lines before removed lines. Added: Cache: partial outage, "
     "Search: operational. Removed: Search: degraded performance, Cache: operational. "
     "Return only JSON mapping each changed service to [previous, current].",
     {"Cache": ["operational", "partial outage"], "Search": ["degraded performance", "operational"]}),
    ("recovery", "Before: API degraded, Jobs down, Images OK, Billing down. After: Billing degraded, "
     "Jobs OK, Images down, API OK. Which services fully recovered? Return only a JSON array of names in alphabetical order.",
     ["API", "Jobs"]),
    ("deduplication", "Here are job events in arrival order as id,revision,state: a,2,done b,1,done a,1,error "
     "c,1,done b,3,error d,4,waiting c,2,done. Keep the greatest revision for each id. "
     "Return only a sorted JSON array of the ids whose current state is done.", ["a", "c"]),
    ("timing", "Ignore cold starts. Request times in ms: cold 9500, warm 840, warm 610, warm 770, "
     "warm 810, cold 7200, warm 660, warm 780. Return only a JSON object with median and range of warm times, "
     "where range means max minus min.", {"median": 775, "range": 230}),
    ("code", "Trace this Python function. Return only a JSON array of the results for f([2,2,3]), "
     "f([4,4]), f([]) in that order.\ndef f(xs):\n    seen=set()\n    return [x for x in xs if x in seen or seen.add(x)]",
     [[2], [4], []]),
    ("aggregation", "Sum the units for shipped rows by SKU. A shipped 12, B returned 9, B shipped 7, "
     "A shipped 6, C queued 15, B shipped 11, D shipped 4. Exclude SKUs with no shipments. "
     "Reply with just a JSON object of totals.", {"A": 18, "B": 18, "D": 4}),
    ("calendar", "Two people are available 09:00-12:00. One is busy 09:10-09:45 and 11:00-11:15. "
     "The other is busy 09:35-10:05 and 11:30-12:00. Find their earliest shared 40 minute slot "
     "starting on a quarter hour. Reply with only a JSON array [\"HH:MM\",\"HH:MM\"].", ["10:15", "10:55"]),
    ("join", "Release table as build:owner is 102:Lee, 103:Bo, 104:Lee, 105:Ari. "
     "Results as build:platform:result are 102:mac:pass, 103:mac:fail, 104:ios:fail, "
     "103:ios:fail, 105:mac:pass, 102:ios:fail. Count distinct failed builds by owner, omit zeros. "
     "Respond with only a JSON object.", {"Lee": 2, "Bo": 1}),
]


def request(port, prompt=None, limit=128):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=40)
    try:
        if prompt is None:
            conn.request("GET", "/v1/models")
        else:
            payload = {"model": "glimmer_1_5", "messages": [{"role": "user", "content": prompt}],
                       "stream": False, "temperature": 0, "max_tokens": limit, "reasoning_effort": "low"}
            conn.request("POST", "/v1/chat/completions", json.dumps(payload), {"Content-Type": "application/json"})
        response = conn.getresponse()
        if response.status != 200:
            raise ValueError("Native model is not ready.")
        return json.loads(response.read())
    finally:
        conn.close()


def work_samples(port):
    results = []
    for name, prompt, expected in TASKS:
        start = time.monotonic()
        response = request(port, prompt, 384)
        ms = round((time.monotonic() - start) * 1000, 2)
        reply = response["choices"][0]
        content = (reply["message"]["content"] or "").strip()
        try:
            value = json.loads(content.removeprefix("```json").removesuffix("```").strip())
            passed = reply["finish_reason"] == "stop" and value == expected
        except ValueError:
            passed = False
        results.append({"name": name, "passed": passed, "ms": ms, "tokens": response["usage"]["completion_tokens"]})
    return results


def benchmark(server, path):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    process = subprocess.Popen([server, "serve", "--host", "127.0.0.1", "--port", str(port), "--concurrency", "1",
                                "--prefix-cache-entries", "0", "--kv-storage", "q4_gs32_zpf16", "--context", "32768",
                                "--model", path], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, start_new_session=True,
                               env={**os.environ, "HF_HUB_OFFLINE": "1"})
    try:
        deadline = time.monotonic() + 120
        while process.poll() is None and time.monotonic() < deadline:
            try:
                if any(row["id"] == "glimmer_1_5" for row in request(port)["data"]):
                    break
            except (OSError, ValueError):
                pass
            time.sleep(0.5)
        else:
            raise RuntimeError("Glimmer failed to load.")
        request(port, "Reply with the word ready.")
        times, tokens = [], []
        for prompt, expected in CHECKS * 3:
            start = time.monotonic()
            response = request(port, prompt)
            times.append(round((time.monotonic() - start) * 1000, 2))
            tokens.append(response.get("usage", {}).get("completion_tokens"))
            reply = response["choices"][0]
            if reply["finish_reason"] != "stop" or (reply["message"]["content"] or "").strip(" .\n!").lower() != expected:
                raise ValueError("Glimmer failed a simple answer check.")
        samples = work_samples(port)
        return {"median": statistics.median(times), "ms": times, "tokens": tokens,
                "tasks": samples, "taskMedian": statistics.median(r["ms"] for r in samples)}
    finally:
        # If a chat arrives during shutdown, finish reaping this worker and
        # exit before starting another server.
        interrupted = False

        def defer_stop(*_):
            nonlocal interrupted
            interrupted = True

        signal.signal(signal.SIGTERM, defer_stop)
        try:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=6)
        except subprocess.TimeoutExpired:
            pass
        finally:
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            process.wait()
            signal.signal(signal.SIGTERM, stop)
            if interrupted:
                stop()


def stop(*_):
    raise SystemExit(1)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, stop)
    spec = json.load(sys.stdin)
    result = {}
    for key in ("parent", "output"):
        print(json.dumps({"stage": "Timing " + ("current" if key == "parent" else "updated") + " Glimmer responses"}), flush=True)
        result[key] = benchmark(spec["server"], spec[key])
    print(json.dumps({"result": result}))
