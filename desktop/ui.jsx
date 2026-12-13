import React, { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { motion } from "motion/react";
import {
  ArrowUpFromLine,
  Copy,
  Clipboard,
  FolderOpen,
  Link2,
  QrCode,
  Power,
  Send,
  Smartphone,
  Usb,
  Wifi,
  RefreshCw,
  X,
  Radio,
  File,
  FileText,
  Image as ImageIcon,
  Film,
  Music,
  FileArchive,
  Check,
  Trash2,
  History,
  ArrowUpRight,
  ArrowDownLeft,
  Plus,
} from "lucide-react";
const { act, drop, subscribe } = window.hub;
const bytes = (n) =>
  n < 1000
    ? n + " B"
    : n < 1e6
      ? (n / 1000).toFixed(1) + " KB"
      : n < 1e9
        ? (n / 1e6).toFixed(1) + " MB"
        : (n / 1e9).toFixed(2) + " GB";
const { duration } = require("./progress");
function TransferBar({ stats, label }) {
  const percent = stats?.percent ?? 0;
  const rate = stats?.rate ?? 0;
  return (
    <div className="transfer">
      <div>
        <b>{label}</b>
        {stats?.total > 0 && (
          <small>
            {bytes(stats.bytes)} of {bytes(stats.total)}
          </small>
        )}
        <strong>{percent}%</strong>
      </div>
      <progress aria-label={label} value={percent} max={100} />
      <div>
        <small>
          {rate
            ? rate < 100000
              ? (rate / 1000).toFixed(1) + " KB/s"
              : (rate / 1e6).toFixed(1) + " MB/s"
            : "Starting…"}
        </small>
        <small>{duration(stats?.seconds)}</small>
      </div>
    </div>
  );
}
function FileName({ name }) {
  const split = name.lastIndexOf(".");
  const ext = split > 0 && name.length - split <= 10 ? name.slice(split) : "";
  return (
    <span className="file-name" title={name}>
      <bdi dir="auto">{ext ? name.slice(0, split) : name}</bdi>
      <span>{ext}</span>
    </span>
  );
}
function FileRow({ name, size, children, compact = false }) {
  const ext = name.split(".").pop().toLowerCase();
  const [Icon, tone] =
    ext === "pdf"
      ? [FileText, "pdf"]
      : /^(jpg|jpeg|png|heic|avif|webp|gif|svg|tiff)$/.test(ext)
        ? [ImageIcon, "photo"]
        : /^(mp4|mov|mkv|webm|avi)$/.test(ext)
          ? [Film, "media"]
          : /^(mp3|wav|flac|m4a|aac)$/.test(ext)
            ? [Music, "media"]
            : /^(zip|7z|rar|gz|tar)$/.test(ext)
              ? [FileArchive, "archive"]
              : [File, "doc"];
  return (
    <li className={"file-row" + (compact ? " compact" : "")}>
      <span aria-hidden="true" className={"file-icon " + tone}>
        <Icon size={compact ? 14 : 19} strokeWidth={1.85} />
      </span>
      <div className="min-w-0">
        <FileName name={name} />
        {size != null && <small>{bytes(size)}</small>}
      </div>
      {children}
    </li>
  );
}
function FileStatus({ stats, start, size }) {
  const sent = stats?.bytes ?? 0;
  if (stats && (size ? sent >= start + size : sent > start))
    return (
      <span className="file-done" role="img" aria-label="Sent" title="Sent">
        <Check size={14} strokeWidth={2.8} />
      </span>
    );
  if (!stats || sent < start || !size)
    return <small className="file-wait">Queued</small>;
  const percent = Math.floor(((sent - start) * 100) / size);
  return (
    <span className="file-percent" aria-label={percent + "% sent"}>
      <span
        aria-hidden="true"
        className="file-ring"
        style={{ "--done": percent + "%" }}
      />
      {percent}%
    </span>
  );
}
function Selection({ files, total, quick }) {
  let offset = 0;
  return (
    <>
      <div className="file-heading">
        <h2>
          {files.length} {files.length === 1 ? "file" : "files"}
        </h2>
        <small>· {bytes(total)}</small>
        {!quick && (
          <button className="quiet add-files" onClick={() => act("choose")}>
            <Plus size={15} />
            Add files
          </button>
        )}
        <button
          className="quiet"
          aria-label={quick ? "Cancel transfer" : "Clear selection"}
          title={quick ? "Cancel transfer" : "Clear selection"}
          onClick={() => act(quick ? "stop" : "reset")}
        >
          <X size={16} />
        </button>
      </div>
      <ul aria-label="Selected files" className="file-list">
        {files.map(({ name, size }, index) => {
          const start = offset;
          offset += size;
          return (
            <FileRow key={index} name={name} size={size}>
              {quick ? (
                <FileStatus stats={quick.progress} start={start} size={size} />
              ) : (
                <button
                  aria-label={"Remove " + name}
                  title="Remove file"
                  className="quiet remove-file"
                  onClick={() => act("removeFile", { index })}
                >
                  <X size={14} />
                </button>
              )}
            </FileRow>
          );
        })}
      </ul>
    </>
  );
}

function HistoryPanel({ entries, error, undoUntil }) {
  return (
    <section className="history history-page">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2">
          <History size={16} />
          History
        </h2>
        <div className="flex items-center gap-2">
          {undoUntil && <button className="quiet" onClick={() => act("undoClearHistory")}>Undo clear</button>}
          {entries.length > 0 && <button className="quiet" onClick={() => act("clearHistory")}>Clear history</button>}
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      {!entries.length && <p className="mt-1">No transfers yet</p>}
      <div className="history-list">
        {entries.map((entry, i) => {
          const outgoing = entry.direction === "Sent";
          const Icon = outgoing ? ArrowUpRight : ArrowDownLeft;
          const title =
            entry.files.length > 1
              ? entry.files.length + " files"
              : entry.files[0] || entry.kind;
          const when = new Date(entry.time);
          return (
            <div key={entry.time + "-" + i} className="history-item">
              <Icon size={18} style={{ color: "var(--accent)" }} />
              <div className="min-w-0 flex-1">
                <div className="history-item-heading">
                  <b className="history-item-title" title={title}>
                    {title}
                  </b>
                  <small className="history-item-date" title={when.toLocaleString()}>
                    {when.toLocaleString(undefined, {
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </small>
                  <button className="quiet history-delete" title="Delete this entry" aria-label="Delete history entry" onClick={() => act("removeHistory", { index: i })}><Trash2 size={14} /></button>
                </div>
                <small>
                  {entry.status === "Completed"
                    ? entry.direction
                    : entry.status}{" "}
                  {outgoing ? "to" : "from"} {entry.device}
                  {entry.files.length ? " · " + bytes(entry.size) : ""}
                </small>
                {entry.files.length > 0 && (
                  <details>
                    <summary>View files</summary>
                    <ul>
                      {entry.files.map((name, index) => (
                        <li key={index} className="history-file">
                          <span className="truncate">{name}</span>
                          {entry.paths?.[index] && (
                            <span className="history-file-actions">
                              <button className="quiet" onClick={() => act("openHistoryFile", { entry: i, file: index })}>Open</button>
                              <button className="quiet" onClick={() => act("showHistoryFile", { entry: i, file: index })}>Show in Finder</button>
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
function USBPanel({ s }) {
  const [selected, setSelected] = useState([]);
  const [stack, setStack] = useState([]);
  return (
    <div className={`usb-panel ${s.files.length ? "" : "usb-panel-browse"}`}>
      <div className="flex items-center justify-between">
        {s.files.length > 0 && <h2 className="flex items-center gap-2"><Usb size={17} /> Send via USB</h2>}
        <button
          className="quiet"
          aria-label="Refresh USB devices"
          title="Refresh USB devices"
          disabled={s.usbScanning}
          onClick={() => act("scanUSB")}
        >
          <RefreshCw size={15} />
        </button>
      </div>
      {s.usbDevices.map((d) => (
        <div key={d.id}>
          {!!s.files.length && <button className="primary w-full my-2" disabled={s.usbScanning} onClick={() => act("sendUSB", { id: d.id })}>
            <Send size={15} /><span className="truncate">{s.files.length > 1 ? "Send all to " : "Send to "}{d.name}</span>
          </button>}
          {!s.usbListing && <button className="browse-phone" onClick={() => { setStack([]); setSelected([]); act("browseUSB", { id: d.id }); }}><FolderOpen size={16} /> Browse {d.name} files</button>}
          {s.usbListing?.id === d.id && <div className="phone-browser">
            <div className="flex items-center gap-2"><b>Phone files</b><button className="quiet" onClick={() => { const next=stack.slice(0,-1); setStack(next); setSelected([]); act("browseUSB", {id:d.id,parent:next.at(-1)}); }}>Back</button><button className="quiet" onClick={() => {setStack([]);setSelected([]);act("browseUSB",{id:d.id});}}>Root</button></div>
            <div className="phone-file-list">{s.usbListing.items.map((item,index)=><div className="phone-file" key={item.id}><button className="quiet" onClick={()=>{if(item.folder){setStack([...stack,s.usbListing.parent]);setSelected([]);act("browseUSB",{id:d.id,parent:item.id});}else setSelected(selected.includes(index)?selected.filter(x=>x!==index):[...selected,index]);}}>{item.folder?"📁":selected.includes(index)?"☑":"□"} {item.name}</button><small>{item.folder?"Folder":bytes(item.size)}</small></div>)}</div>
            <button className="primary" disabled={!selected.length} onClick={()=>{act("copyUSBFiles",{items:selected});setSelected([]);}}>Copy selected to Mac</button>
          </div>}
        </div>
      ))}
      <p>
        {!s.files.length
          ? s.usbError || "Browse folders and copy files from your phone to this Mac."
          : s.usbScanning
          ? "Checking USB…"
          : s.usbError ||
            (s.usbDevices.length
              ? "Saves to Download/Near Share on Android."
              : "Unlock Android, connect a data cable and select File Transfer in the USB notification.")}
      </p>
    </div>
  );
}
function App() {
  const [s, set] = useState({
    nearby: [],
    usbDevices: [],
    requests: [],
    inbox: [],
    files: [],
    history: [],
  });
  const [text, edit] = useState(""),
    [drag, hover] = useState(false);
  const [page, setPage] = useState("home");
  const activeProgress = Math.max(0, s.quick?.progress?.percent ?? 0, ...s.requests.filter((r) => r.accepted).map((r) => r.progress?.percent ?? 0));
  const completeNotice = s.notice?.startsWith("100%") ?? false;
  const outlineProgress = completeNotice ? 100 : activeProgress;
  useEffect(() => {
    document.body.style.setProperty("--transfer-progress", outlineProgress + "%");
    document.body.classList.toggle("transfer-active", outlineProgress > 0);
    document.body.classList.toggle("transfer-complete", completeNotice);
    return () => {
      document.body.classList.remove("transfer-complete", "transfer-active");
    };
  }, [outlineProgress, completeNotice]);
  useEffect(() => {
    if (s.available && s.file && !s.quickQR) act("quickQR");
  }, [s.available, s.file]);
  useEffect(() => subscribe(set), []);
  return (
    <>
      <header />
      <main
        className={`px-5 pb-5 space-y-3 ${page === "history" ? "history-mode" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          hover(true);
        }}
        onDragLeave={() => hover(false)}
        onDrop={(e) => {
          e.preventDefault();
          hover(false);
          if (e.dataTransfer.files.length)
            drop(Array.from(e.dataTransfer.files));
        }}
      >
        <div className="flex items-center justify-between">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="font-semibold text-[26px] tracking-tight">Near Share</h1>
            </div>
            <p className="flex items-center gap-1">
              <Radio size={14} />
              {s.mac || "This Mac"} · Quick Share
            </p>
          </div>
          <div className="flex items-center gap-2">
          {!!s.usbDevices.length && <span className="usb-badge"><Usb size={15} />{s.usbDevices.length === 1 ? s.usbDevices[0].name : "USB devices"}</span>}
          {!!s.nearby.length && <span className="usb-badge wifi-badge"><Wifi size={15} />{s.nearby.length === 1 ? s.nearby[0].name : `${s.nearby.length} devices`}</span>}
          <button className="quiet" onClick={() => setPage(page === "history" ? "home" : "history")}>
            <History size={16} /> {page === "history" ? "Back" : "History"}
          </button>
          </div>
        </div>
        {page === "history" ? (
          <HistoryPanel entries={s.history} error={s.historyError} undoUntil={s.historyUndoUntil} />
        ) : <>
        {s.notice && (
          <div className="notice-banner">
            <span>{s.notice}</span>
            {s.noticeAction?.path && <button className="quiet" onClick={() => act("openNotice")}>Open</button>}
            {s.noticeAction?.kind === "usb" && <small>USB copies are saved on the phone. Open Download/Near Share there.</small>}
            <button className="quiet" aria-label="Dismiss" onClick={() => act("notice")}><X size={15} /></button>
          </div>
        )}
        {s.requests.map((r) => (
          <section key={r.id}>
            <b>{r.name}</b>
            {r.files?.length ? (
              <>
                <p>
                  {r.files.length} {r.files.length === 1 ? "file" : "files"} ·{" "}
                  {bytes(r.size)}
                </p>
                <ul className="file-list">
                  {r.files.map((name, index) => (
                    <FileRow name={name} key={index} compact />
                  ))}
                </ul>
              </>
            ) : (
              <div>{r.label}</div>
            )}
            {!r.accepted && r.pin && <p>Compare code · {r.pin}</p>}
            {r.accepted ? (
              <TransferBar label="Receiving" stats={r.progress} />
            ) : (
              <>
                {[true, false].map((accept) => (
                  <button
                    key={String(accept)}
                    className={accept ? "primary" : "quiet"}
                    onClick={() => act("consent", { id: r.id, accept })}
                  >
                    {accept ? "Accept" : "Decline"}
                  </button>
                ))}
              </>
            )}
          </section>
        ))}
        <motion.section
          className={s.file ? "" : "drop-panel"}
          animate={{ scale: drag ? 1.025 : 1 }}
          style={{ borderColor: drag ? "var(--accent)" : undefined }}
        >
          {s.file ? (
            <>
              {s.files.length ? (
                <Selection
                  files={s.files}
                  total={s.totalSize}
                  quick={s.quick}
                />
              ) : (
                <div className="flex items-center gap-2">
                  <Clipboard size={18} />
                  <b className="flex-1 truncate">{s.file}</b>
                  <button
                    aria-label="Cancel"
                    onClick={() => act(s.quick ? "stop" : "reset")}
                  >
                    <X size={15} />
                  </button>
                </div>
              )}
              {s.quick ? (
                <div>
                  <p className="my-2">Sending to {s.quick.name}</p>
                  {s.quick.stopping ? (
                    "Canceling…"
                  ) : s.quick.progress != null ? (
                    <TransferBar label="Overall" stats={s.quick.progress} />
                  ) : s.quick.pin ? (
                    "Compare code · " + s.quick.pin
                  ) : s.quick.usb ? (
                    "Opening Download/Near Share…"
                  ) : (
                    "Connecting…"
                  )}
                </div>
              ) : (
                <>
                  {!!s.files.length && <USBPanel s={s} />}
                  <h2 className="mt-4 mb-1 flex items-center gap-2"><Wifi size={17} /> Send with Quick Share</h2>
                  <p className="mb-3">
                    <b>Choose how to connect</b><br />
                  </p>
                  <div className="quick-qr-option">
                    <b className="connection-heading">Mac to Android · QR code</b>
                    {s.available && !s.quickQR && (s.qrError ? <button className="quiet" onClick={() => act("quickQR")}>{s.qrError}</button> : <small>Preparing QR code…</small>)}
                    {s.quickQR && <img className="quick-qr" alt="Quick Share QR code" src={s.quickQR} />}
                    <small className="qr-help">Scan with your Android camera. The selected files start sending when your phone connects.</small>
                  </div>
                  <div className="qr-alternative"><span>OR</span></div>
                  <p className="mb-3">
                    <b className="connection-heading">Mac to Android · Wi-Fi</b><br />
                    1. Connect your Mac and phone to the same Wi-Fi network.<br />
                    2. Open Quick Share → Receive on your phone.<br />
                    3. When your phone appears below, click <b>Send to [phone name]</b> to start sending.<br />
                  </p>
                  {s.nearby.map((d) => (
                    <button
                      key={d.id}
                      onClick={() => act("quick", { id: d.id })}
                    >
                      <Smartphone size={16} />{" "}
                      Send to {d.name}
                    </button>
                  ))}
                  {!s.nearby.length && <p role="status" className="mt-2">Looking for nearby devices…</p>}
                </>
              )}
            </>
          ) : (
            <button
              className="drop-zone w-full flex-col"
              onClick={() => act("choose")}
            >
              <span className="orb">
                <ArrowUpFromLine size={25} strokeWidth={1.8} />
              </span>
              Drop files to send<small>Quick Share or USB · Click to browse</small>
            </button>
          )}
        </motion.section>
        {!s.file && !!s.usbDevices.length && <USBPanel s={s} />}
        {!s.file && (
          <section className="space-y-3">
            <h2>Clipboard & links</h2>
            <textarea
              rows="2"
              maxLength={16000}
              placeholder="Type or paste text or a URL…"
              value={text}
              onChange={(e) => edit(e.target.value)}
            />
            <div className="flex justify-between">
              <button
                onClick={async () => edit((await act("clipboard")) || "")}
              >
                <Clipboard size={15} />
                Paste
              </button>
              <button
                disabled={!text.trim() || text.length > 16000 || !s.available}
                className="primary"
                onClick={() => act("send", { text })}
              >
                <Send size={15} />
                Choose device
              </button>
            </div>
          </section>
        )}
        {s.inbox.length > 0 && (
          <section>
            <div className="flex justify-between items-center">
              <h2>Received</h2>
              <button className="quiet" onClick={() => act("clear")}>
                Clear
              </button>
            </div>
            {s.inbox.map(({ name, text }, i) => (
              <div className="my-2 flex items-center gap-3" key={i}>
                <div className="flex-1">
                  <small>{name}</small>
                  <div className="line-clamp-3 whitespace-pre-wrap">{text}</div>
                </div>
                <button onClick={() => act("copy", { text })}>
                  {/^https?:\/\//i.test(text) ? (
                    <Link2 size={14} />
                  ) : (
                    <Copy size={14} />
                  )}
                  Copy
                </button>
              </div>
            ))}
          </section>
        )}
        {!s.file && (
          <section className="receive-card">
            <span className="receive-orb"><ArrowDownLeft size={23} /></span>
            <b>To receive</b>
            <p>On Android, tap <strong>Share → Quick Share</strong> and choose {s.mac || "this Mac"}.</p>
          </section>
        )}
        <section className="destination">
          <div className="flex items-center gap-2">
            <button
              className="location"
              title={s.folder}
              aria-label={"Open " + s.folder + " in Finder"}
              onClick={() => act("downloads")}
            >
              <FolderOpen size={24} strokeWidth={1.6} />
              <span className="min-w-0 text-left">
                <small>Save to</small>
                <strong className="block truncate">{s.folderName}</strong>
              </span>
            </button>
            <button onClick={() => act("chooseFolder")}>Change…</button>
          </div>
          {s.customFolder && (
            <div className="mt-2 flex items-center gap-1">
              <small className="truncate flex-1" title={s.folder}>
                {s.folder}
              </small>
              <button className="quiet" onClick={() => act("resetFolder")}>
                Use default
              </button>
            </div>
          )}
          {s.folderError && (
            <p role="alert">
              Folder unavailable. Choose a writable folder or reconnect the
              drive.<button onClick={() => act("checkFolder")}>Retry</button>
            </p>
          )}
        </section>
        <div className="flex items-center justify-between">
          <p className="flex items-center gap-2">
            <Radio size={15} />
            {s.visibility}
          </p>
          <button className="quiet" onClick={() => act("quit")}>
            <Power size={15} />
            Quit
          </button>
        </div>
        </>}
      </main>
    </>
  );
}
createRoot(document.getElementById("root")).render(<App />);
