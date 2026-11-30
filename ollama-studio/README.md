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
3. Open **http://localhost:8080**

Ollama on another machine:
```bash
OLLAMA_HOST=http://192.168.1.50:11434 python3 server.py
```
Other options: `PORT=9000`, `BIND=0.0.0.0` (expose on your LAN), `WHISPER_MODEL=small`.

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

**Models page**: pull models with progress, see what's loaded in memory (unload it), view details, delete, set the default. Badges show vision / thinking / tools support.

**Settings**: Ollama URL & connection test, default model, global system prompt, temperature / top-p / top-k / context size / max tokens / seed / keep-alive, voice options, backup export / import, wipe data.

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

## Privacy

Chats, projects and files are stored in your browser (IndexedDB). Nothing is sent anywhere except to your Ollama server (and, if you use the browser's built-in speech recognition in Chrome, audio goes to Google — use local Whisper to stay fully offline).

## Tips

- Large documents: raise **Context window** in Settings → Model (e.g. 32k) and the model's memory use grows accordingly.
- Connecting straight to Ollama without `server.py` (e.g. Settings URL `http://localhost:11434`) requires starting Ollama with `OLLAMA_ORIGINS=*`.

## Project layout

```
server.py          static server + Ollama proxy + optional Whisper STT
public/index.html  app shell
public/css/        styles (theme colours at the top of styles.css)
public/js/app.js   UI, chats, projects, files page, models, settings
public/js/files.js file parsers & previews (PDF, Office, CAD, …)
public/js/speech.js TTS / STT
public/vendor/     marked, DOMPurify, highlight.js, pdf.js, mammoth, SheetJS, JSZip
```
