import 'dotenv/config';
import { app, BrowserWindow } from 'electron';
import path from 'node:path';
import { createApp } from '../server/app.mjs';

let apiServer;

async function startApplication() {
  const webServer = createApp({ staticDir: path.join(app.getAppPath(), 'dist') });
  apiServer = webServer.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    apiServer.once('listening', resolve);
    apiServer.once('error', reject);
  });

  const window = new BrowserWindow({
    width: 1180,
    height: 900,
    minWidth: 360,
    minHeight: 620,
    backgroundColor: '#f5f7f8',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  await window.loadURL(`http://127.0.0.1:${apiServer.address().port}`);
}

app.whenReady().then(startApplication).catch((error) => {
  console.error('Could not start AI Computer Doctor:', error);
  app.quit();
});

app.on('window-all-closed', () => {
  if (apiServer) apiServer.close();
  if (process.platform !== 'darwin') app.quit();
});
