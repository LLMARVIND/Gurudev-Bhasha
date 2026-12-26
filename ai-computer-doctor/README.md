# AI Computer Doctor

A standalone React + Vite web app with an Express API, an offline troubleshooting guide, optional OpenAI-compatible AI, and an Electron Windows installer. It lives in this folder and does not replace the repository's existing root application.

## Requirements

- Node.js 20.19+ for web development
- Node.js 22.12+ to build or run the Electron desktop app
- npm

## Run the web app locally

From this directory:

```powershell
npm install
npm run server
```

In another terminal:

```powershell
npm run dev
```

Open the local address printed by Vite. The API listens on `127.0.0.1:4174`; Vite proxies `/api` requests to it. The offline guide works without network access once the app is running.

## Configure online AI (optional)

Copy `.env.example` to `.env`, then set:

- `OPENAI_API_KEY` — provider API key
- `OPENAI_BASE_URL` — API root, default `https://api.openai.com/v1`
- `OPENAI_MODEL` — model name, default `gpt-4o-mini`

The server sends the user's problem to the configured provider. If the provider is missing, unreachable, times out, or returns an invalid response, the app uses its built-in guide instead. Keep `.env` private; never commit API keys.

## Windows desktop app

Install dependencies, then run:

```powershell
npm run desktop
```

If npm reports that Electron install scripts were blocked, approve the desktop packages and install again:

```powershell
npm install-scripts approve electron electron-winstaller
npm install
```

Build an installable Windows installer:

```powershell
npm run desktop:package
```

The installer is written to `release/`. Desktop mode runs the UI and API on a loopback-only local server. To use online AI in the desktop app, define the provider environment variables before launching it.

## Validation

```powershell
npm test
npm run build
```
