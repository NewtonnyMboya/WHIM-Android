const { app, BrowserWindow, shell } = require("electron");
const { autoUpdater } = require("electron-updater");
const path = require("node:path");
const { fileURLToPath } = require("node:url");

function createWindow() {
  const packagedApp = path.join(process.resourcesPath, "app", "index.html");
  const developmentApp = path.join(__dirname, "..", "index.html");
  const appFile = app.isPackaged ? packagedApp : developmentApp;

  const window = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 900,
    minHeight: 650,
    autoHideMenuBar: true,
    backgroundColor: "#0b1729",
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false
    }
  });

  window.loadFile(appFile);

  window.webContents.on("will-navigate", (event, url) => {
    let target;
    try {
      target = new URL(url);
    } catch {
      event.preventDefault();
      return;
    }

    if (target.protocol === "file:") {
      try {
        if (fileURLToPath(target) === appFile) return;
      } catch {
        // Invalid local file navigation is denied below.
      }
    }

    event.preventDefault();
    if (target.protocol === "https:") {
      shell.openExternal(target.href);
    }
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const target = new URL(url);
      if (target.protocol === "https:") {
        shell.openExternal(target.href);
      }
    } catch {
      // Invalid or unsupported destinations are denied.
    }
    return { action: "deny" };
  });
}

function configureAutomaticUpdates() {
  if (!app.isPackaged) return;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowDowngrade = false;
  autoUpdater.checkForUpdatesAndNotify().catch((error) => {
    console.error("WHIM update check failed:", error?.message || error);
  });
}

app.whenReady().then(() => {
  createWindow();
  configureAutomaticUpdates();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});