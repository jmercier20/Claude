# Ollama Studio

A Claude-style chat interface for **any model running on [Ollama](https://ollama.com)** — light grey design with red highlights, projects, a file library, rich file import, and voice (TTS + STT).

No build step and no npm install: plain HTML/JS plus a tiny Python server. All libraries are bundled in `public/vendor`, so it works fully offline.

## Quick start

1. Install and start Ollama, then pull a model:
   ```bash
   ollama pull llama3.2
   ```
2. Start Ollama Studio (Python 3.8+):
   ```bash
   python3 server.py
   ```
   Windows: double-click `start.bat`. macOS/Linux: `./start.sh`.
3. Open **http://localhost:9000**

Ollama on another machine:
```bash
OLLAMA_HOST=http://192.168.1.50:11434 python3 server.py
```
Other options: `PORT=9000`, `PUBLIC_URL=https://pc.tailnet.ts.net` (when behind a proxy such as `tailscale serve`), `BIND=0.0.0.0` (expose on your LAN), `WHISPER_MODEL=small`.

## Features

**Chat**
- Works with every Ollama model; switch model per chat from the composer
- Streaming Markdown answers, syntax-highlighted code with Copy / Download / **live HTML & SVG preview**
- Reasoning models (qwen3, deepseek-r1, gpt-oss…): collapsible "Thought process" + Think toggle
- Vision models (gemma3, llava, qwen2.5vl…): attach or paste images
- Stop, regenerate, edit & resend, copy, tokens/s stats
- Automatic chat titles, star/rename/move/delete, export to Markdown or JSON, full-text chat search

**Projects**
- Group chats by project
- Project **instructions** (custom system prompt) and **knowledge files** shared by every chat in the project
- Context-usage bar so you know how much fits in the model's context window

**Files** — import almost anything (drag & drop, paste, or the + button)

| Type | Formats | What the model gets |
|---|---|---|
| PDF | .pdf | Text per page; scanned PDFs → page images for vision models |
| Word / text docs | .docx, .odt, .rtf, (.doc best effort) | Full text, formatted preview |
| Spreadsheets | .xlsx, .xls, .xlsm, .ods, .csv, .tsv | Every sheet as CSV, table preview |
| Presentations | .pptx, .odp | Slide text + speaker notes |
| CAD | .dxf, .stl, .obj, .step/.stp, .iges/.igs, .ifc, .dwg, G-code | DXF: layers, entities, extents, texts + 2D drawing preview. STL/OBJ: size, area, volume + 3D wireframe preview. STEP/IGES/IFC: header, parts, entity counts. DWG: version + strings (export to DXF for full geometry) |
| Images | .png, .jpg, .webp, .gif, .svg… | Image (vision models) |
| Code & text | 80+ extensions, .md, .json, .xml, .html, .log… | Raw text, highlighted preview |
| Archives / ebooks | .zip, .epub | File list + contents of text files |
| Audio | .mp3, .wav, .m4a… | Transcript (with local Whisper) |

- **Files page**: every file you've imported, searchable by name *and* content, filter by type, preview, download, re-attach, or add to a project
- **Side panel** (`Ctrl+.`): files in the current chat / project + full preview (PDF pages, sheets, Word, CAD drawings, images, code)

**Voice**
- **Text-to-speech**: read any answer aloud, or auto-read every answer; choose voice, speed, pitch
- **Speech-to-text**: mic button to dictate
- **Voice conversation mode** (headphones button): talk hands-free — it listens, sends when you pause, speaks the answer while it streams, then listens again
- Uses the browser's speech engine (Chrome / Edge / Safari). For **offline** recognition in any browser:
  ```bash
  pip install faster-whisper
  ```
  then restart `server.py` and choose "Local Whisper" in Settings → Voice (audio files also get transcribed automatically).

**Appearance & branding** (Settings → Appearance)
- 8 theme presets (Grey & red, HAL 9000, Dark, Red sidebar, Warm paper, Ocean blue, Forest, High contrast)
- Pick any colour: background, sidebar/menu background & text, cards/panels, composer/inputs/dropdowns, text, highlight, your message bubble, borders
- Fonts for interface, responses and headings; response text size; chat width
- Upload your own logo (also becomes the browser tab icon), rename the app, give the assistant a display name, custom greeting

**Connectors (plugins)** — sidebar → Connectors. Tool-capable models (qwen3, llama3.1/3.2, mistral, gpt-oss…) call them automatically; anything that sends or changes data asks for your approval first.

| Connector | What the model can do | Setup |
|---|---|---|
| Calculator & clock | Exact math, current date/time | none |
| Files library | Search/read every file you imported | none |
| Web search & fetch | DuckDuckGo search, read web pages | none |
| Microsoft 365 | Search/read/send Outlook mail, list/create calendar events, search contacts, search/read OneDrive & SharePoint files | Register a free app in Microsoft Entra (steps shown in the app), paste the Client ID, Connect |
| QuickBooks Online | Query customers, invoices, bills, payments, items, accounts…; P&L, balance sheet, cash flow, aging reports (read-only) | Create an app at developer.intuit.com (steps shown in the app), paste Client ID + Secret, Connect |
| Custom webhooks & APIs | Any HTTP endpoint becomes a tool: Zapier, Make, n8n, Power Automate, Slack, Trello, Notion, your own API… | Add URL, method, parameters |

Connector secrets (QuickBooks) are stored only on your computer in `data/integrations.json`; Microsoft sign-in tokens stay in your browser.

**Models page**: pull models with progress, see what's loaded in memory (unload it), view details, delete, set the default. Badges show vision / thinking / tools support.

**Settings**: Ollama URL & connection test, default model, global system prompt, temperature / top-p / top-k / context size / max tokens / seed / keep-alive, voice options, backup export / import, wipe data.

## Use it from other devices (Tailscale)

Keep the server on localhost and let Tailscale publish it with HTTPS (needed for the microphone and Microsoft sign-in):

```bash
python3 server.py                      # runs on http://localhost:9000
tailscale serve --bg --https=8443 9000
```

Then open `https://<machine-name>.<your-tailnet>.ts.net:8443` on any device in your tailnet.
(`--https=8443` keeps port 443 free for anything else you already publish with `tailscale serve`; 443 and 10000 also work.) All devices share the same chats and projects (see *Sync across devices*).

## Keyboard shortcuts

| Keys | Action |
|---|---|
| `Enter` / `Shift+Enter` | Send / new line |
| `Ctrl+Shift+O` | New chat |
| `Ctrl+K` | Search chats |
| `Ctrl+B` | Toggle sidebar |
| `Ctrl+.` | Toggle files/preview panel |
| `Ctrl+U` | Attach files |
| `Esc` | Stop generating / stop speaking |

## Sync across devices

Projects, chats, files (including the originals), settings, theme, logo and connector setup are stored by the server in `data/studio.db` on the computer running `server.py`. Every browser and device that opens the app (localhost, Tailscale, LAN) sees the same data, and changes show up on the others within a few seconds. Data from older versions (kept only in one browser) is moved over automatically the first time you open the new version in that browser.

Per-device settings that are not synced: Ollama URL, TTS voice, speech engine. Microsoft 365 sign-in is per browser.

**Back up** by copying the `data/` folder (or Settings → Data → Export backup).

## Privacy

Chats, projects and files are stored on your own computer (`data/studio.db`). Nothing is sent anywhere except to your Ollama server (and, if you use the browser's built-in speech recognition in Chrome, audio goes to Google — use local Whisper to stay fully offline).

## Tips

- Large documents: raise **Context window** in Settings → Model (e.g. 32k) and the model's memory use grows accordingly.
- Connecting straight to Ollama without `server.py` (e.g. Settings URL `http://localhost:11434`) requires starting Ollama with `OLLAMA_ORIGINS=*`.

## Project layout

```
server.py          static server + Ollama proxy + optional Whisper STT
integrations.py    connector backends (web, webhooks, QuickBooks OAuth)
storage.py         shared storage + change feed (SQLite in data/)
public/index.html  app shell
public/css/        styles (theme colours at the top of styles.css)
public/js/app.js   UI, chats, projects, files page, models, settings
public/js/files.js file parsers & previews (PDF, Office, CAD, …)
public/js/speech.js TTS / STT
public/js/plugins.js connectors / tools
public/js/appearance.js themes, colours, fonts, branding
public/vendor/     marked, DOMPurify, highlight.js, pdf.js, mammoth, SheetJS, JSZip
```
