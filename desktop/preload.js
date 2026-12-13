const { contextBridge, ipcRenderer, webUtils } = require("electron");
contextBridge.exposeInMainWorld("hub", {
  subscribe: (fn) => {
    const listener = (_, state) => fn(state);
    ipcRenderer.on("state", listener);
    ipcRenderer.invoke("action", "refresh");
    return () => ipcRenderer.removeListener("state", listener);
  },
  act: (cmd, data) => ipcRenderer.invoke("action", cmd, data),
  drop: (files) =>
    ipcRenderer.invoke("action", "drop", {
      paths: files.map((file) => webUtils.getPathForFile(file)),
    }),
});
