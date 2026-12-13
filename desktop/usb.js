// The native process owns a single MTP session for the entire batch.
// File data never passes through Electron or the React renderer.
const { spawn, execFile } = require("node:child_process");
const { createInterface } = require("node:readline");
const { createHash } = require("node:crypto");

function runUSB(executable, request, onSample = () => {}) {
  const child = spawn(executable, [], { stdio: ["pipe", "pipe", "ignore"] });
  let stopping = false,
    timer,
    killTimer,
    completed = [],
    result,
    failure;
  const timeout = () => {
    clearTimeout(timer);
    timer = setTimeout(
      () => {
        failure =
          "The phone stopped responding. Reconnect the cable and try again.";
        child.kill("SIGKILL");
      },
      request.cmd === "scan" ? 12000 : 60000,
    );
  };
  const promise = new Promise((resolve, reject) => {
    timeout();
    child.on("error", () => {
      failure =
        "USB helper unavailable. Rebuild USB support and reopen the app.";
    });
    child.stdin.on("error", () => {});
    createInterface({ input: child.stdout }).on("line", (line) => {
      timeout();
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        return;
      }
      switch (event.kind) {
        case "devices":
          result = event.devices;
          break;
        case "file":
          completed.push(event.name);
        case "progress":
          onSample(event);
          break;
        case "done":
          result = event.files;
          break;
        case "listing":
          result = event;
          onSample(event);
          break;
        case "error":
          failure = event.message;
          break;
      }
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      if (code === 0 && result && !failure) return resolve(result);
      const error = new Error(
        stopping
          ? "USB transfer canceled"
          : failure ||
              "USB disconnected. Unlock your phone and select File Transfer.",
      );
      error.completed = completed;
      error.canceled = stopping;
      reject(error);
    });
    child.stdin.end(JSON.stringify(request));
  });
  return {
    promise,
    cancel() {
      if (stopping) return;
      stopping = true;
      child.kill("SIGTERM");
      killTimer = setTimeout(() => child.kill("SIGKILL"), 4000);
    },
  };
}

// Watch changes to the USB tree without repeatedly opening a phone's storage.
function watchUSB(check, refresh) {
  let last,
    checking = false;
  function poll() {
    if (checking || !check()) return;
    checking = true;
    execFile(
      "/usr/sbin/ioreg",
      ["-p", "IOUSB", "-w0"],
      { timeout: 3000 },
      (err, tree) => {
        checking = false;
        if (err || !check()) return;
        const topology = tree
          .split("\n")
          .map((line) => line.split(", registered")[0])
          .join("\n");
        const signature = createHash("sha256").update(topology).digest("hex");
        if (signature !== last) {
          last = signature;
          refresh();
        }
      },
    );
  }
  const timer = setInterval(poll, 2500);
  poll();
  return () => clearInterval(timer);
}
module.exports = { runUSB, watchUSB };
