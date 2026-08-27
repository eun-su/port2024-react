# Event BGM Controller

Event operation BGM controller created by **Eunsu Kim**.

Current version: **1.4**

## Stack

- React 19
- Vite
- HTML5 Audio API
- LocalStorage
- GitHub Pages

## Features

- Multiple local audio files
- Playlist reorder / delete
- Play, pause, stop, previous, next, replay
- Numeric volume presets: 0–9 → 0–90%
- Fade In / Fade Out with custom duration and target volume
- Automatic fade for pause / stop
- Custom keyboard shortcuts
- Persistent settings
- Long filename hover marquee

## Local development

```bash
npm install
npm run dev
```

## Production build

```bash
npm run build
npm run preview
```

## GitHub Pages

The Vite base is configured for:

`/eunsu-bgm-controller/`

Repository settings:

1. Settings → Pages
2. Build and deployment → Source → **GitHub Actions**
3. Push to `main`
4. The included workflow deploys `dist`

Expected URL:

`https://eun-su.github.io/eunsu-bgm-controller/`

## Default shortcuts

| Action | Key |
| --- | --- |
| Play | `=` |
| Pause + Fade | `-` |
| Stop + Fade | `\` |
| Previous | `,` |
| Next | `.` |
| Replay | `/` |
| Fade Out | `[` |
| Fade In | `]` |
| Volume | `0`–`9` |

> Browser limitation: shortcuts only work while the web app has focus. Global shortcuts while PowerPoint has focus require a desktop wrapper such as Electron or Tauri.

## Privacy

Selected audio files remain local to the user's browser session. This project does not upload MP3 files to GitHub or a server.
