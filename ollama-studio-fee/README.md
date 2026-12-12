# Fee Studio

A private, organized AI assistant for Fee, running on your own computer with **Ollama**.
It's a separate app from Ollama Studio: its own folder, its own data, its own password and its own port (**9100**).
It uses the same Ollama, so the same models.

Everything stays on this computer unless you switch on a connector (for example Microsoft 365).

---

**👉 Full step-by-step install guide for Windows: [docs/INSTALL-WINDOWS.md](docs/INSTALL-WINDOWS.md)**

## 1. Install (once)

You need **Python 3.9 or newer** ([python.org/downloads](https://www.python.org/downloads/), and tick *"Add python.exe to PATH"*) and **Ollama** running.

1. Open the `ollama-studio-fee` folder.
2. Double-click **`install.bat`**. It creates a private Python environment inside the folder and asks whether to add offline speech recognition (optional, about 300 MB).

## 2. Start

Double-click **`start.bat`**. A window opens and the app opens in your browser at **http://localhost:9100**.
Keep that window open while you use the app (closing it stops Fee Studio).

**First time only:** the app asks for a *setup code* and a new password.
The setup code is printed in the start window and saved in `data\SETUP-CODE.txt`. After that, you only need the password. You stay signed in for 6 months on each device.

Forgot the password? Close the app, then in the folder run:
```bash
.venv\Scripts\python server.py --set-password
```

## 3. Start automatically when you log in (optional)

Double-click **`autostart-on.bat`**. Fee Studio then starts in the background (no window) each time you log in to Windows. Its log goes to `data\server.log`.
To undo: double-click **`autostart-off.bat`**.

## 4. Open it on a phone (Tailscale)

Fee Studio only listens on this computer. Tailscale publishes it privately to your own devices, with HTTPS (needed for the microphone).

Run these in a terminal on this computer, **one at a time**, and check each result:

1. Check that port 9100 is Fee Studio's (it should show one LISTENING line while Fee Studio runs, and nothing when it is stopped):
   ```bash
   netstat -ano | findstr :9100
   ```
2. See what Tailscale already publishes (your other apps on 8443 and 10000 must stay as they are):
   ```bash
   tailscale serve status
   ```
3. Publish Fee Studio on its own HTTPS port, 8444:
   ```bash
   tailscale serve --bg --https=8444 9100
   ```
4. On the phone (with the Tailscale app signed in), open `https://<computer-name>.<your-tailnet>.ts.net:8444`.

Never run `tailscale serve reset`: it would remove your other apps' entries too.
To stop publishing only Fee Studio: `tailscale serve --https=8444 off`.

**Sign in with Tailscale instead of a password (optional):** Settings → Security → *Tailscale sign-in*. List only Fee's Tailscale account.

## 5. How it's organized

| Idea | What it means |
|---|---|
| **Spaces** | *Personal* and *Business* (add more). Switch at the top of the sidebar. Each space has its own chats, projects, notes, tasks, files, folders, connector switches, instructions, default model and color. Nothing crosses over unless you use **Move to space…**. |
| **Folders** | Nested folders in each space, holding chats, notes, tasks, files and projects together (for example *Clients › Acme*). |
| **Tags, colors, pins, favorites, archive** | On every item's **⋯** menu. Pinned items sit at the top of the sidebar. Archived items are hidden but kept (see *Archive*). |
| **Bulk actions** | Tick the boxes on any list (or Shift-click a row), then file, tag, color, pin, archive, move or delete them all at once. |
| **Smart folders** | Saved searches, for example *Business, #client-x, last 30 days*. Use *Save as smart folder* on any search. |
| **Search everything** | **Ctrl+K** (or *Search* in the sidebar). Searches titles and contents. Tips: `#tag`, `in:business`, `in:all`, `type:note`, `days:30`, `is:fav`, `is:open`, `folder:Clients`. |
| **Notes** | Markdown notebook with folders, tags and project links. Under any answer, click the **note icon** to save it as a note. |
| **Tasks** | Due dates, priorities, projects. Quick-add understands `Call Bob friday !high #client-x`. The assistant can suggest tasks (*⋯ → Find tasks in this chat*, or the *Tasks & notes* connector), and **nothing is added until you approve**. |
| **Prompt library** | Saved prompts with blanks like `{recipient}`. Type `/` in the message box. Built-in commands: `/task …`, `/note …`, `/tasks`. |
| **Assistants** | Personas such as *Bookkeeper*, *Email writer* or *Travel planner*, each with its own instructions, model, knowledge files and connectors. Pick one with the robot button in the message box. |
| **Outlook** | Sidebar → *Outlook* (needs the Microsoft 365 connector). **Mail:** folders, search, read emails safely (tracking images blocked until you click *Show images*), reply or write emails (the AI can draft; sending always asks for approval), save attachments into Files, turn an email into a task or note. **Calendar:** day / week / month agenda of all your calendars, including calendars shared with you; hide any calendar; new events (optionally as Teams meetings, approval first); *Prepare meeting notes*. **Teams meetings:** last 7 days and next 2 weeks, with a big *Join* button. |
| **Memory** | Sidebar → More → *Memory*. Facts the assistant should remember about you, per space (e.g. "I prefer meetings before 11am"). Add, edit, switch off, delete, or turn memory off for a whole space. The assistant can *suggest* a memory (you approve), or type `/remember …` in a chat. **Import** your memory from Claude: paste it, or choose Claude's data-export .zip / `memories.json` (only the memory file is read) — you review every item and choose its space before anything is saved. |
| **Travel days** | Sidebar → More → *Travel days* (or the Travel planner's card). Tracks Schengen stays (90 days in any 180 for a Canadian passport) and USA stays (182 days in any 12 months), plus the IRS 183-day tax test. Shows days used, *must leave by*, when days free up, and checks planned trips before booking. The Travel planner assistant uses it too ("Can I spend May in Portugal?"). Arrival and departure days both count. It's a planning aid: the border officer's decision wins. |
| **Templates** | Note, document and project templates (*Meeting notes*, *Client project* with starter tasks, *Trip*…). |

Everything from Ollama Studio is still here: projects with instructions and knowledge files, a file library (PDF, Office, CSV, CAD…), preview panel, voice, themes and branding, connectors (Microsoft 365, QuickBooks, web search, calculator, webhooks), and sync across devices.

## 6. Backups

- **Automatic:** a daily backup (2 am, or the first time the app runs after that), kept 14 days. Change this in **Settings → Backups & data**.
- **Back up now / Download / Restore** are on the same page. A restore first makes a safety backup of what you have now, so it can be undone. It never changes your password.
- Backups are zip files in `data\backups`. For extra safety, copy that folder to a USB drive or cloud folder now and then.
- To move to a new computer: copy the whole `ollama-studio-fee` folder (including `data`).

## 7. Privacy & safety

- Data lives in `ollama-studio-fee\data` (`studio.db`, settings, connector secrets). Only your Windows account can open it (`install.bat` sets this), and it is never committed to git.
- Fee Studio refuses to start if its data folder points into another app's folder, so it can't touch Ollama Studio's data.
- Anything that **sends, posts, pays, deletes or creates something outside the app** asks for approval first and shows exactly what will happen.
- Note: browsers share cookies between ports on the same computer name, so your other local apps can see that a Fee Studio cookie exists (they can't use it to sign in elsewhere). The cookie has its own name, so the apps never clash.

## 8. If something goes wrong

| Problem | Fix |
|---|---|
| Yellow banner *"Ollama isn't answering"* | Start the Ollama app. Notes, tasks and files keep working meanwhile. |
| *"Port 9100 is already in use"* | Fee Studio is probably already running (autostart). Just open http://localhost:9100. |
| *"The model … isn't installed"* | Pick another model in the message box, or download it on **Models**. Models are shared with your other apps, so deleting one deletes it for them too. |
| Signed out | Reload the page and enter the password. |

## 9. For the technically curious

```
server.py        web server: sign-in check, static files, Ollama proxy, speech-to-text
config.py        port 9100, data folder, safety checks
auth.py          password, sessions, Tailscale identity
storage.py       SQLite storage + full-text search (FTS5), per-space
backup.py        daily backups, retention, restore
integrations.py  connector back-ends (web, webhooks, QuickBooks)
public/js/       app.js (routing, sync) · chat.js · org.js (spaces, folders, tags, smart folders, bulk)
                 notes.js · tasks.js · prompts.js · assistants.js · templates.js · palette.js (Ctrl+K)
                 pages.js (projects, files, models, connectors) · settings.js · plugins.js (connectors)
tests/           mock Ollama + Playwright browser tests (python tests/run_e2e.py tests/e2e_phase1.cjs)
docs/            connector setup guides
```
