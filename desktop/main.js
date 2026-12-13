const {
  app,
  BrowserWindow,
  Tray,
  nativeImage,
  Menu,
  Notification,
  ipcMain,
  dialog,
  clipboard,
  shell,
} = require("electron");
const fs = require("node:fs"),
  path = require("node:path");
const { spawn } = require("node:child_process");
const QR = require("qrcode");
const { receiveFolders } = require("./folders");
const { batch, historyStore } = require("./transfers");
let folders, history;
let historyUndo = null;
const smoke = process.argv.includes("--smoke");
app.setName("Near Share");
if (!smoke && !app.requestSingleInstanceLock()) app.quit();
let win,
  tray,
  helper,
  source,
  quitting = false;
const state = {
  available: false,
  usbDevices: [],
  nearby: [],
  requests: [],
  inbox: [],
  files: [],
  history: [],
  visibility: "Starting Quick Share…",
};
function show() {
  win?.show();
  win?.focus();
}
function openHistoryFile(entryIndex, fileIndex, reveal = false) {
  const entry = state.history[entryIndex];
  const file = entry?.paths?.[fileIndex];
  if (!file || !path.isAbsolute(file)) throw Error("This file path is unavailable in history");
  if (!fs.existsSync(file)) throw Error("This file is no longer available at its saved location");
  if (reveal) shell.showItemInFolder(file);
  else return shell.openPath(file).then((error) => { if (error) throw Error(error); });
}
function change() {
  if (!win || win.isDestroyed()) return;
  const count = state.requests.filter((x) => !x.accepted).length;
  tray?.setTitle(count ? " " + count : "");
  win.webContents.send("state", state);
}
function notice(text) {
  state.notice = text;
  state.noticeAction = null;
  change();
}
function notify(title) {
  if (smoke) return;
  const notification = new Notification({ title: "Near Share", body: title });
  notification.on("click", show);
  notification.show();
}
function receive(name, text) {
  state.inbox = [{ name, text }, ...state.inbox].slice(0, 8);
  change();
  notify("New clipboard item from " + name);
}
function command(cmd, data = {}) {
  if (helper?.stdin.writable)
    helper.stdin.write(JSON.stringify({ cmd, ...data }) + "\n");
}
const { transferStats } = require("./progress");
let discoveryTimer;
function discover() {
  clearTimeout(discoveryTimer);
  command("discover");
}
// Keep the live Bonjour results for quick reopens, then discard stale devices.
function pauseDiscovery() {
  clearTimeout(discoveryTimer);
  if (source) return;
  discoveryTimer = setTimeout(() => {
    if (!source && !win.isVisible()) {
      command("stop");
      state.nearby = [];
      change();
    }
  }, 15000);
}
let qrVersion = 0;
let qrRetryTimer, qrRetryCount = 0;
function hideQR() {
  qrVersion++;
  clearTimeout(qrRetryTimer);
  state.quickQR = null;
  command("hideQR");
}
function requestQuickQR() {
  qrVersion++;
  qrRetryCount = 0;
  state.quickQR = null;
  state.qrError = null;
  command("qr");
  clearTimeout(qrRetryTimer);
  const version = qrVersion;
  function retry() {
    if (version !== qrVersion || state.quickQR) return;
    if (qrRetryCount++ < 2) {
      command("qr");
      qrRetryTimer = setTimeout(retry, 1200);
    } else {
      state.qrError = "QR code is taking too long. Retry.";
      change();
    }
  }
  qrRetryTimer = setTimeout(retry, 1200);
}
const { runUSB, watchUSB } = require("./usb");
let watcher, usbScan, usbJob;
function usbPath() {
  const packaged = path.join(process.resourcesPath, "usb", "NearUSB");
  return fs.existsSync(packaged)
    ? packaged
    : path.join(__dirname, ".build", "usb", "NearUSB");
}
async function scanUSB() {
  if (smoke || quitting || usbJob || usbScan) return;
  usbScan = runUSB(usbPath(), { cmd: "scan" });
  try {
    const devices = await usbScan.promise;
    const previous = JSON.stringify(state.usbDevices.map((d) => [d.id, d.name]));
    const next = JSON.stringify(devices.map((d) => [d.id, d.name]));
    if (previous !== next) {
      state.usbDevices = devices;
      state.usbError = null;
      state.usbListing = null;
      change();
    }
  } catch (error) {
    if (state.usbDevices.length || state.usbError !== error.message) {
      state.usbDevices = [];
      state.usbError = error.message;
      state.usbListing = null;
      change();
    }
  } finally {
    usbScan = null;
  }
}
async function sendUSB(id) {
  if (smoke || !source?.paths || state.quick || usbJob) return;
  if (usbScan) throw Error("Wait for the USB scan to finish.");
  const phone = state.usbDevices.find((d) => d.id === id);
  if (!phone) throw Error("Phone disconnected. Refresh USB devices.");
  const selected = batch(source.paths);
  state.files = selected.files;
  state.totalSize = selected.size;
  state.notice = null;
  hideQR();
  const item = (state.quick = { id, name: phone.name + " · USB", usb: true });
  change();
  usbJob = runUSB(
    usbPath(),
    { cmd: "send", id, paths: selected.paths },
    (event) => {
      item.progress = transferStats(item.progress, event);
      change();
    },
  );
  try {
    const names = await usbJob.promise;
    record("Sent", item, "Completed", names, selected.size);
    state.quick = null;
    select(null);
    state.notice = "100% · Saved on " + phone.name + " in Download/Near Share";
    state.noticeAction = { label: "View on phone", kind: "usb" };
    change();
  } catch (error) {
    const saved = error.completed || [];
    const completedSize = selected.files
      .slice(0, saved.length)
      .reduce((n, f) => n + f.size, 0);
    if (saved.length) record("Sent", item, "Completed", saved, completedSize);
    const remaining = selected.files.slice(saved.length);
    if (remaining.length)
      record(
        "Sent",
        item,
        error.canceled ? "Canceled" : "Failed",
        remaining.map((f) => f.name),
        selected.size - completedSize,
      );
    state.quick = null;
    state.files = remaining;
    state.totalSize = selected.size - completedSize;
    state.file =
      remaining.length > 1 ? remaining.length + " files" : remaining[0]?.name;
    source = remaining.length
      ? { paths: selected.paths.slice(saved.length) }
      : null;
    notice((saved.length ? saved.length + " saved. " : "") + error.message);
  } finally {
    usbJob = null;
    if (!quitting) setTimeout(scanUSB, 1200);
  }
}

function record(direction, item, status, savedFiles, size) {
  if (!item) return;
  const incoming = direction === "Received";
  try {
    const fileNames = incoming ? item.files : (savedFiles ?? state.files.map((f) => f.name));
    const paths = incoming ? item.paths ?? [] : state.files.filter((f) => fileNames.includes(f.name)).map((f) => f.path);
    state.history = history.record({
      direction,
      device: item.name,
      status,
      files: fileNames,
      paths,
      size: incoming ? item.size : (size ?? state.totalSize),
      kind: incoming
        ? item.label?.startsWith("Link ·")
          ? "Link"
          : "Text"
        : /^https?:\/\//i.test(source?.text)
          ? "Link"
          : "Text",
    });
  } catch {
    state.historyError = "Could not save transfer history";
  }
}
function addFiles(paths) {
  if (!paths?.length) return;
  select([...(source?.paths || []), ...paths]);
}
function sendQuickToDevice(id, name) {
  if (!source || state.quick) return;
  if (source.paths) {
    const fresh = batch(source.paths);
    state.files = fresh.files;
    state.totalSize = fresh.size;
  }
  state.quick = { id, name };
  command("send", { id, ...source });
  hideQR();
}
function select(paths, text) {
  if (state.quick) throw Error("Finish the current transfer first");
  if (
    text !== undefined &&
    (typeof text !== "string" || !text.trim() || text.length > 16000)
  )
    throw Error("Enter up to 16,000 characters");
  const selected = batch(paths || []);
  source = selected.paths.length
    ? { paths: selected.paths }
    : text
      ? { text }
      : null;
  hideQR();
  state.notice = null;
  state.files = selected.files;
  state.totalSize = selected.size;
  state.file =
    state.files.length > 1
      ? state.files.length + " files"
      : state.files[0]?.name || text?.slice(0, 120) || null;
  state.sharingText = !!text;
  if (source?.paths && !state.usbDevices.length) scanUSB();
  if (source || win.isVisible()) discover();
  else pauseDiscovery();
  change();
}
function quickEvent(e) {
  if (
    state.quick?.usb &&
    (["sent", "error", "pin"].includes(e.kind) ||
      (e.kind === "progress" && !e.incoming))
  )
    return;
  switch (e.kind) {
    case "qr":
      if (!state.quick && e.url?.startsWith("https://quickshare.google/qrcode#key=")) {
        clearTimeout(qrRetryTimer);
        const version = ++qrVersion;
        QR.toDataURL(e.url, { width: 232, margin: 3 })
          .then((qr) => {
            if (version !== qrVersion) return;
            state.quickQR = qr;
            state.qrError = null;
            change();
          })
          .catch(() => {
            state.qrError = "Could not generate QR code. Retry.";
            change();
          });
      }
      break;
    case "visible":
      state.mac = e.name;
      state.available = e.ok;
      state.visibility = e.ok
        ? "Visible to everyone on this network"
        : "Quick Share unavailable";
      break;
    case "device":
    case "remove":
      state.nearby = state.nearby.filter((x) => x.id !== e.id);
      if (e.kind === "device") state.nearby.push(e);
      break;
    case "qrdevice":
      state.nearby = state.nearby.filter((x) => x.id !== e.id);
      state.nearby.push({ id: e.id, name: e.name });
      if (source && !state.quick) sendQuickToDevice(e.id, e.name);
      break;
    case "request":
      state.requests.push(e);
      notify(e.name + " wants to share");
      break;
    case "received":
      {
      const received = state.requests.find((r) => r.id === e.id && r.accepted);
      record(
        "Received",
        received,
        e.ok ? "Completed" : "Failed",
      );
      if (state.requests.some((x) => x.id === e.id && x.accepted))
        state.notice = e.ok
          ? "100% · Received via Quick Share"
          : "Receive failed";
      state.noticeAction = e.ok && received?.paths?.length ? { label: "Open", path: received.paths[0] } : null;
      state.requests = state.requests.filter((x) => x.id !== e.id);
      }
      break;
    case "text":
      receive("Quick Share", e.text);
      break;
    case "pin":
      if (state.quick) state.quick.pin = e.pin;
      break;
    case "progress": {
      const item = e.incoming
        ? state.requests.find((r) => r.id === e.id && r.accepted)
        : state.quick;
      if (!item || item.id !== e.id) return;
      item.progress = transferStats(item.progress, e);
      break;
    }
    case "sent":
      record("Sent", state.quick, "Completed");
      state.quick = null;
      select(null);
      state.notice = "100% · Sent via Quick Share";
      state.noticeAction = state.history[0]?.paths?.[0] ? { label: "Open", path: state.history[0].paths[0] } : null;
      break;
    case "error":
      record("Sent", state.quick, "Failed");
      state.quick = null;
      state.notice = e.text;
      break;
  }
  change();
}
function startQuick() {
  const exe = fs.existsSync(path.join(process.resourcesPath, "NearShare"))
    ? path.join(process.resourcesPath, "NearShare")
    : path.resolve(__dirname, "../NearShare/.build/release/NearShare");
  helper = spawn(exe, [], {
    env: { ...process.env, NEAR_SHARE_FOLDER_FILE: folders.file },
    stdio: ["pipe", "pipe", "ignore"],
  });
  helper.stdin.on("error", () => {});
  require("node:readline")
    .createInterface({ input: helper.stdout })
    .on("line", (line) => {
      try {
        quickEvent(JSON.parse(line));
      } catch {
        notice("Unexpected Quick Share response");
      }
    });
  const stopped = () => {
    state.available = false;
    if (!state.quick?.usb) {
      record("Sent", state.quick, "Interrupted");
      state.quick = null;
    }
    state.quickQR = null;
    for (const item of state.requests)
      if (item.accepted) record("Received", item, "Interrupted");
    state.visibility = "Quick Share offline";
    state.nearby = [];
    state.requests = [];
    change();
  };
  helper.on("error", stopped).on("exit", stopped);
}
app.on("second-instance", show);
app.on("activate", show);
app.on("before-quit", () => {
  quitting = true;
  watcher?.();
  usbScan?.cancel();
  usbJob?.cancel();
  helper?.kill();
});
function refreshFolder() {
  state.folder = folders.current();
  state.customFolder = state.folder !== folders.standard;
  state.folderName = path.basename(state.folder) || state.folder;
  try {
    folders.ready();
    state.folderError = false;
  } catch {
    state.folderError = true;
  }
}
app.whenReady().then(() => {
  if (
    !app.isPackaged &&
    fs.existsSync(path.join(__dirname, "assets", "flash-on.png"))
  )
    app.dock.setIcon(path.join(__dirname, "assets", "flash-on.png"));
  try {
    history = historyStore(
      smoke ? null : path.join(app.getPath("userData"), "transfers.json"),
    );
    state.history = history.list();
  } catch {
    history = historyStore(null);
    state.historyError = "History unavailable. New entries are temporary.";
  }
  folders = receiveFolders(app.getPath("downloads"), app.getPath("userData"));
  refreshFolder();
  if (smoke && ["light", "dark"].includes(process.env.NEAR_THEME))
    require("electron").nativeTheme.themeSource = process.env.NEAR_THEME;
  win = new BrowserWindow({
    width: 438,
    height: 768,
    vibrancy: "under-window",
    visualEffectState: "active",
    backgroundColor: "#00000000",
    trafficLightPosition: { x: 18, y: 16 },
    minWidth: 375,
    minHeight: 520,
    titleBarStyle: "hiddenInset",
    show: !smoke,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      sandbox: true,
      contextIsolation: true,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.on("close", (e) => {
    if (!quitting) {
      e.preventDefault();
      win.hide();
    }
  });
  win.webContents.on("did-finish-load", async () => {
    change();
    if (smoke) {
      quickEvent({ kind: "visible", ok: true, name: "Test Mac" });
      await new Promise((resolve) => setTimeout(resolve, 700));
      const content = await win.webContents.executeJavaScript(
        "document.body.innerText",
      );
      console.log(content);
      if (process.env.NEAR_PREVIEW)
        fs.writeFileSync(
          process.env.NEAR_PREVIEW,
          (await win.webContents.capturePage()).toPNG(),
        );
      try {
        const check = require("node:assert/strict");
        const read = (script) => win.webContents.executeJavaScript(script);
        const waitForUI = () =>
          new Promise((resolve) => setTimeout(resolve, 180));
        check.match(content, /Save to/);
        check.match(content, /Choose device/);
        check.doesNotMatch(
          content,
          /Pair phone|Scan with Near Share|expires in two minutes/i,
        );
        await read('window.hub.act("send",{text:"https://example.org/"})');
        await waitForUI();
        check.match(
          await read("document.body.innerText"),
          /Quick Share → Receive/,
        );
        quickEvent({
          kind: "qr",
          url: "https://quickshare.google/qrcode#key=test",
        });
        await waitForUI();
        check.ok(await read('document.querySelector("img")?.naturalWidth > 0'));
        quickEvent({ kind: "device", id: "test", name: "Test Android" });
        await waitForUI();
        check.match(await read("document.body.innerText"), /Test Android/);
        await read('window.hub.act("quick",{id:"test"})');
        quickEvent({ kind: "pin", pin: "1234" });
        await waitForUI();
        check.match(
          await read("document.body.innerText"),
          /Compare code · 1234/,
        );
        quickEvent({
          kind: "progress",
          id: "test",
          incoming: false,
          bytes: 5000000,
          total: 10000000,
          elapsed: 1,
        });
        await waitForUI();
        check.match(await read("document.body.innerText"), /50%/);
        check.match(await read("document.body.innerText"), /5.0 MB.s/);
        quickEvent({ kind: "sent" });
        quickEvent({
          kind: "request",
          id: "in",
          name: "Android",
          label: "sample.bin",
          size: 20000000,
        });
        await read('window.hub.act("consent",{id:"in",accept:true})');
        quickEvent({
          kind: "progress",
          id: "in",
          incoming: true,
          bytes: 5000000,
          total: 20000000,
          elapsed: 1,
        });
        await waitForUI();
        check.match(await read("document.body.innerText"), /25%/);
        if (process.env.NEAR_PREVIEW)
          fs.writeFileSync(
            process.env.NEAR_PREVIEW,
            (await win.webContents.capturePage()).toPNG(),
          );
        quickEvent({ kind: "received", id: "in", ok: true });
        quickEvent({ kind: "text", text: "Hello 🌐" });
        await waitForUI();
        check.match(await read("document.body.innerText"), /Hello 🌐/);
        select(
          ["index.html", "preload.js"].map((f) => path.join(__dirname, f)),
        );
        await waitForUI();
        check.match(await read("document.body.innerText"), /2 files/);
        state.usbDevices = [{ id: "test-usb", name: "Test USB" }];
        change();
        await waitForUI();
        check.match(
          await read("document.body.innerText"),
          /Send all to Test USB/,
        );
        if (process.env.USB_PREVIEW)
          fs.writeFileSync(
            process.env.USB_PREVIEW,
            (await win.webContents.capturePage()).toPNG(),
          );
        await read('window.hub.act("removeFile",{index:0})');
        check.equal(source.paths.length, 1);
        addFiles([path.join(__dirname, "index.html")]);
        await read('window.hub.act("quick",{id:"test"})');
        check.equal(source.paths.length, 2);
        quickEvent({ kind: "sent" });
        await waitForUI();
        check.equal(state.history[0].files.length, 2);
        check.match(await read("document.body.innerText"), /History/);
        check.match(await read("document.body.innerText"), /View files/);
        if (process.env.NEAR_PREVIEW) {
          await read("window.scrollTo(0,document.body.scrollHeight)");
          await waitForUI();
          fs.writeFileSync(
            process.env.NEAR_PREVIEW,
            (await win.webContents.capturePage()).toPNG(),
          );
        }
        await read('window.hub.act("clearHistory")');
        check.equal(state.history.length, 0);
        console.log("Quick Share interface checks passed");
        app.exit(0);
      } catch (error) {
        console.error(error);
        app.exit(1);
      }
    }
  });
  win.loadFile("index.html");
  if (smoke) return;
  tray = new Tray(nativeImage.createFromNamedImage("NSShareTemplate"));
  tray.setToolTip("Near Share");
  tray.on("click", () =>
    win.isVisible() && win.isFocused() ? win.hide() : show(),
  );
  tray.on("right-click", () =>
    tray.popUpContextMenu(
      Menu.buildFromTemplate([
        { label: "Open Near Share", click: show },
        { role: "quit" },
      ]),
    ),
  );
  watcher = watchUSB(
    () => !quitting && win.isVisible() && !usbJob && !usbScan,
    scanUSB,
  );
  win.on("show", scanUSB);
  startQuick();
  discover();
  win.on("show", discover);
  win.on("hide", pauseDiscovery);
});
ipcMain.handle("action", async (event, cmd, data = {}) => {
  if (event.sender !== win.webContents) return;
  const { id, text } = data;
  try {
    switch (cmd) {
      case "refresh":
        break;
      case "clipboard":
        return clipboard.readText();
      case "copy":
        clipboard.writeText(text);
        notice("Copied to clipboard");
        break;
      case "clear":
        state.inbox = [];
        break;
      case "send":
        select(null, text);
        break;
      case "choose": {
        const result = await dialog.showOpenDialog(win, {
          properties: ["openFile", "multiSelections"],
        });
        if (!result.canceled) addFiles(result.filePaths);
        break;
      }
      case "drop":
        addFiles(data.paths);
        break;
      case "removeFile":
        if (source?.paths)
          select(source.paths.filter((_, i) => i !== data.index));
        break;
      case "clearHistory":
        historyUndo = state.history;
        state.history = history.clear();
        state.historyUndoUntil = Date.now() + 10000;
        setTimeout(() => {
          if (state.historyUndoUntil && Date.now() >= state.historyUndoUntil) {
            historyUndo = null;
            state.historyUndoUntil = null;
            change();
          }
        }, 10000);
        break;
      case "undoClearHistory":
        if (historyUndo && Date.now() <= state.historyUndoUntil) state.history = history.restore(historyUndo);
        historyUndo = null;
        state.historyUndoUntil = null;
        break;
      case "removeHistory":
        state.history = history.remove(data.index);
        break;
      case "openHistoryFile": {
        await openHistoryFile(data.entry, data.file);
        break;
      }
      case "showHistoryFile": {
        openHistoryFile(data.entry, data.file, true);
        break;
      }
      case "reset":
        select(null);
        break;
      case "hideQR":
        hideQR();
        break;
      case "quickQR":
        requestQuickQR();
        break;
      case "scanUSB":
        return scanUSB();
      case "sendUSB":
        await sendUSB(id);
        break;
      case "browseUSB": {
        const phoneId = data.id;
        const listing = await runUSB(usbPath(), { cmd: "browse", id: phoneId, parent: data.parent }).promise;
        state.usbListing = { id: phoneId, parent: listing.parent, items: listing.items };
        break;
      }
      case "copyUSBFiles": {
        const listing = state.usbListing;
        const selected = (data.items || []).filter((item) => listing?.items[item]?.folder === false);
        if (!selected.length) return;
        const result = await dialog.showOpenDialog(win, { properties: ["openDirectory", "createDirectory"], title: "Choose where to copy files" });
        if (result.canceled) return;
        const paths = selected.map((index) => {
          const rawName = path.basename(listing.items[index].name);
          const original = rawName === "." || rawName === ".." ? "phone-file" : rawName;
          let target = path.join(result.filePaths[0], original), n = 2;
          const ext = path.extname(original), base = path.basename(original, ext);
          while (fs.existsSync(target)) target = path.join(result.filePaths[0], `${base} (${n++})${ext}`);
          return target;
        });
        const files = selected.map((index) => listing.items[index].id);
        await runUSB(usbPath(), { cmd: "download", id: listing.id, items: files, paths }).promise;
        notice("Copied " + selected.length + (selected.length === 1 ? " file" : " files") + " from " + (state.usbDevices.find((d) => d.id === listing.id)?.name || "phone"));
        break;
      }
      case "quick":
        const device = state.nearby.find((d) => d.id === id);
        if (!device) throw Error("Device no longer available");
        sendQuickToDevice(id, device.name);
        break;
      case "stop":
        if (state.quick?.usb) {
          state.quick.stopping = true;
          usbJob?.cancel();
          break;
        }
        record("Sent", state.quick, "Canceled");
        command("cancel");
        state.quick = null;
        break;
      case "consent": {
        const item = state.requests.find((x) => x.id === id);
        if (!item || item.accepted) return;
        if (data.accept) item.accepted = true;
        else state.requests = state.requests.filter((x) => x.id !== id);
        command(cmd, data);
        break;
      }
      case "downloads":
        {
          const error = await shell.openPath(folders.ready());
          if (error) throw Error(error);
        }
        break;
      case "chooseFolder":
      case "resetFolder": {
        let selected;
        if (cmd === "chooseFolder") {
          const result = await dialog.showOpenDialog(win, {
            title: "Save received files in",
            buttonLabel: "Choose Folder",
            defaultPath: state.folderError
              ? app.getPath("downloads")
              : folders.current(),
            properties: ["openDirectory", "createDirectory"],
          });
          if (result.canceled) return;
          selected = result.filePaths[0];
        }
        folders.choose(selected);
        refreshFolder();
        state.notice = "New requests will save to " + state.folderName;
        break;
      }
      case "checkFolder":
        refreshFolder();
        break;
      case "notice":
        state.notice = null;
        state.noticeAction = null;
        break;
      case "openNotice": {
        const file = state.noticeAction?.path;
        if (!file || !path.isAbsolute(file) || !fs.existsSync(file)) throw Error("This file is no longer available");
        const error = await shell.openPath(file);
        if (error) throw Error(error);
        break;
      }
      case "quit":
        app.quit();
        break;
    }
    change();
  } catch (e) {
    notice(e.message);
  }
});
