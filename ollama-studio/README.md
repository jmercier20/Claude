# Ollama Studio

A private, organized AI assistant that runs on your own computer with **Ollama**. It looks and works like Claude's app, keeps your personal and business life apart, and stays in sync on every device you open it from.

**Install or upgrade: [docs/INSTALL-WINDOWS.md](docs/INSTALL-WINDOWS.md)** (about 10 minutes)

---

## Quick start

You need **Ollama** running and **Python 3.9+**.

1. Double-click **`install.bat`** (once).
2. Double-click **`start.bat`**. Your browser opens **http://localhost:9000**.
3. The first time only, enter the **setup code** shown in the black window (also in `data\SETUP-CODE.txt`) and choose a password.

On macOS / Linux, run `python3 server.py` instead.

## What it can do

### Chat
- Works with every Ollama model. Answers stream in, with code highlighting, copy, a live HTML/SVG preview, and stop / regenerate / edit.
- Reasoning models show their thought process; vision models can see your images.
- **Assistants:** personas such as *Email writer* or *Bookkeeper*, each with its own instructions, model, files and connectors.
- **Prompt library:** type `/` in the message box. Built-in commands: `/task`, `/note`, `/tasks`.
- **Compare models:** ask up to three models at once and keep the best answer.
- **Voice:** dictate, read answers aloud, or have a hands-free conversation. Optional offline Whisper.

### Organization
- **Spaces:** *Personal* and *Business*, and you can add more. Each space has its own chats, notes, tasks, files, meetings, boards, memory, connectors and instructions.
- **Folders** (nested), **tags**, **colors**, **pins**, **favorites**, **archive** and **bulk actions** on everything.
- **Smart folders:** saved searches such as *Business · #client-acme · last 30 days*.
- **Ctrl+K:** search everything (titles and contents) and run any command.
- **Projects:** instructions plus knowledge files shared by every chat in the project.
- **Notes** (Markdown), **Tasks** (due dates, priorities, quick-add like `Call Bob friday !high`), and **Templates**.

### Meetings and read.ai
- read.ai sends each meeting report automatically: summary, action items, key questions, topics, chapters, transcript with speakers, and a link to the report.
- **Filing rules**, for example: meetings with `acme.com` go to *Business*, tagged `#client-acme`.
- **Import** any transcript: paste text, or choose a TXT, VTT/SRT captions, Word, PDF or read.ai JSON file. It's summarized with AI.
- Turn **action items into tasks** (you review them first), **ask about a meeting** in chat, save it as a note, and search inside the transcript.
- The assistant can **search all your meetings**, for example: "What did we decide with Acme in November?"

### Whiteboards
- A full **Excalidraw** hand-drawn whiteboard, built in and working offline: shapes, arrows, text, drawing, images and its library.
- **Draw with AI:** describe a flowchart, org chart, mind map or timeline, and it's drawn and laid out for you.
- **Send to chat**, which includes the picture and its labels so any model can read it. Download as PNG, SVG or `.excalidraw`.
- Boards are filed, tagged and searchable like everything else, including the text written on them.

### Memory
- Facts the assistant keeps in mind in every chat of a space, such as your company, preferences or key people.
- The assistant suggests memories, and nothing is saved until you approve. You can edit, pause or delete any of them.

### Security check-up
- **More → Security → Run check-up** (about a minute). It checks **this PC, Ollama Studio and Fee Studio**:
  - **Both apps:** does anything open without a password? Are forged requests from other websites refused? Can the app be reached straight from the network instead of only this PC? Can the read.ai webhook address be guessed? Is the sign-in cookie protected? Is password guessing blocked, even by someone faking their address? Is the password strong? Is the data folder private?
  - **This PC:** open ports and the programs behind them, whether Ollama is exposed to the network, what Tailscale publishes (private serve vs public Funnel), Windows Firewall, Defender, updates, Remote Desktop, SMB1, UAC and disk encryption.
- Each finding is rated **Risk / Check / Info / OK**, with plain-English steps to fix it. Making a data folder private is one click, after you confirm. Nothing else is changed for you.
- **Ask the Security advisor**: an assistant that explains the report and what to fix first. It can also run a new check-up.
- Runs automatically once a month (optional). It only looks at this computer and its own apps.

### PDF → DXF converter (for LibreCAD)
- Open a PDF in **Files**, then click the **cube** button (or **⋯ → Convert to DXF**).
- **Vector PDFs** (exported from CAD): lines and text are copied exactly; each colour gets its own layer.
- **Scanned PDFs**: the page is traced into layers:
  - **LINES:** long straight lines (walls, outlines), squared and joined at corners.
  - **DETAILS:** doors, furniture, symbols.
  - **NOTES:** red/blue handwriting.
  - **SCAN:** the original page as a faint background.
- **Real scale:** click both ends of a dimension you know and type its length; the DXF comes out life-size, in metres or another unit.
- The PDF is never changed. The DXF is downloaded and also saved in Files next to the PDF.
- Needs the optional **CAD tools** add-on (`install.bat` → Y).

### Excel spreadsheets
- Ask the assistant to **create** a spreadsheet or **change** one in Files (add columns, formulas, totals, sort, filter, formatting). Use the **📊 Spreadsheet assistant**.
- Edits are shown for approval and saved as a **new copy** ("… (edited).xlsx"). The original is never changed.
- **Edit cells yourself:** open a spreadsheet in Files and click the **pencil** button.
- Formulas stay live in Excel. Charts, pictures and pivot tables aren't kept in edited copies (you're warned first).
- With Microsoft 365 connected, it can also edit Excel files **in OneDrive** (with approval).
- Needs the optional **Excel tools** add-on (`install.bat` → Y).

### Files
Import almost anything: PDF (scanned pages are sent as images), Word, Excel/CSV, PowerPoint, OpenDocument, CAD (DXF, DWG, STL, OBJ, STEP, IGES), images, audio (transcribed with Whisper), code, ZIP and EPUB. Each file gets a full preview.

### Connectors (tools the assistant can use)
| Connector | What it does |
|---|---|
| Calculator & clock, Files library, Tasks & notes, Memory, Meetings, Security check-up, Excel spreadsheets | Built in, no setup |
| Web search & fetch | Searches the web and reads pages (no API key) |
| **read.ai** | Receives meeting reports automatically |
| **Telegram** | Chat with your assistant from your phone, by text or voice note. No public address needed |
| Microsoft 365 | Outlook mail, calendar, contacts, OneDrive, Excel files in OneDrive |
| QuickBooks Online | Customers, invoices and reports (read-only) |
| Custom webhooks | Anything else, through Zapier, Make, n8n, Power Automate or your own API |

Anything that **sends, changes or creates** something outside the app asks for your approval first. Setup steps for each connector: [docs/CONNECTORS.md](docs/CONNECTORS.md).

### Everything else
- **Sign-in:** one password, and you stay signed in for 6 months per device. Optional sign-in with your Tailscale account.
- **Sync:** every browser and device sees the same data within seconds.
- **Backups:** daily automatic backups (kept 14 days), plus *Back up now*, *Download* and *Restore* in Settings.
- **Appearance:** 10 themes including *HAL 9000*, any colors, fonts, text size, your own logo, the app name and the assistant's name.
- **Install as an app on your phone**, with a layout that fits phones.

## Where your data is

Everything is in the **`data`** folder next to `server.py`: the database, settings, connector secrets and backups. It never leaves your computer, except for requests to Ollama and to connectors you switch on. To move the app to a new computer, copy the whole folder.

## For the technically curious

```
server.py          web server: sign-in check, static files, Ollama proxy, speech-to-text
config.py · auth.py · storage.py (SQLite + full-text search) · backup.py
integrations.py    web search / fetch, webhooks, QuickBooks OAuth
readai.py          read.ai webhook + meeting import, filing rules
pdf2dxf.py         PDF → DXF converter (tracing scans with OpenCV, writing DXF with ezdxf)
excel.py           create / edit / read Excel files (openpyxl)
telegram_bot.py    Telegram bot (long polling)
security.py        read-only security check-up of this PC, Ollama Studio and Fee Studio
public/js/         app.js · chat.js · org.js · notes.js · tasks.js · meetings.js · boards.js · memory.js · compare.js · …
public/vendor/     marked, DOMPurify, highlight.js, pdf.js, mammoth, SheetJS, JSZip, Excalidraw + React (all offline)
tests/             mock Ollama + mock Telegram + browser tests:
                   python tests/run_e2e.py tests/e2e_phase1.cjs
                   python tests/run_e2e.py tests/e2e_new.cjs
                   FEE_APP=../ollama-studio-fee python tests/run_e2e.py tests/e2e_security.cjs
                   python tests/run_e2e.py tests/e2e_pdf2dxf.cjs
                   python tests/migrate_check.py
```
