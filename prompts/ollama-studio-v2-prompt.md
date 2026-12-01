# Prompt: build a second, upgraded Ollama Studio for another person

> **How to use:** fill in the `[BRACKETS]` below, then paste everything under the line into a new Claude Code session on the `jmercier20/Claude` repo.

---

## Context

In this repository there is an app called **Ollama Studio** (folder `ollama-studio/`, branch `claude/intelligent-wozniak-2ae8t6`). It is a Claude-style web front end for local LLMs running on Ollama. It has:
- a Python standard-library server (`server.py`) that serves the UI, proxies to Ollama, and stores data in SQLite (`storage.py`)
- connectors (`integrations.py` plus `public/js/plugins.js`) that use Ollama tool calling: Microsoft 365, QuickBooks Online, web search, a calculator, a files library, and custom webhooks
- projects, a file library (PDF, Office, CSV, CAD and more), a preview panel, TTS/STT, a voice conversation mode, themes and branding, and sync across devices

Read the whole `ollama-studio/` folder and its README before you start.

I want a **second, separate and more capable version** for another person: **[PERSON'S NAME]**. It runs on the **same machine** as my current apps and talks to the **same Ollama** (and so uses the same models). It must have **its own data, its own settings and its own ports**. It must never read or change my Ollama Studio data.

I am new to this, so explain things simply, make good default choices, and ask me before anything risky.

## Hard constraints: do not break what already runs

The machine already runs:
- another app on **port 8080**, published on Tailscale's HTTPS port **8443**
- my Ollama Studio on **port 9000**, published on Tailscale's HTTPS port **10000**
- Ollama on port **11434**

Rules:
1. The new app uses internal port **[9100]**. Check that the port is free first (`lsof -i :9100` or `netstat`). If it isn't, pick another free port and tell me.
2. Publish it on Tailscale with a **new** HTTPS port: `tailscale serve --bg --https=[8444] 9100`. Before running anything, show me `tailscale serve status`. **Never** run `tailscale serve reset`, and never run a serve or off command for ports 443, 8443 or 10000. If Tailscale refuses the port, stop and propose alternatives (for example a path on an existing port with `--set-path`, which requires the app to support a base path). Don't improvise.
3. Put the app in its own folder, `ollama-studio-[name]/`, with its own `data/` directory, its own start scripts, and a different app name and theme, so nobody confuses the two.
4. Don't modify `ollama-studio/`. If you improve shared code, copy it into the new folder.
5. Commit on a new branch, `claude/ollama-studio-[name]`, and push it. Don't open a PR unless I ask.

## Who it's for

[PERSON'S NAME] is **very organized** and will use it for both **personal and business** work. They want to **talk to the assistant by voice** and connect **read.ai** meeting transcripts. Design every feature around organization: everything should be findable, labeled, filed and searchable, and personal and business must stay cleanly separated.

## Features

Keep **everything** the current Ollama Studio has. Then add the features below in **phases**, with a working, tested app and a commit at the end of each phase. At the start of each phase, give me a short plan of what you'll build.

### Phase 1: Foundation and organization
- **Login:** a password with a long-lived session, so only this person can open their app. Optionally trust Tailscale identity headers (`Tailscale-User-Login`) and allow only their Tailscale account.
- **Spaces:** a top-level switch between **Personal** and **Business** (allow more spaces). Each space has its own projects, chats, files, memories, connectors, instructions, default model and color, and nothing leaks between spaces unless the user moves it.
- **Folders, tags, colors, pins, favorites and archive** for chats, projects, files and notes. Nested folders. Bulk select, move and tag.
- **Smart folders:** saved searches such as "Business, tagged #client-x, last 30 days".
- **Global search and a command palette (Ctrl+K)** across chats, files, notes, meetings, tasks and contacts. Full-text search now, semantic search in phase 2.
- **Notes:** a Markdown notebook with folders and tags, linkable to projects. Turn an AI answer into a note in one click.
- **Tasks:** a to-do list with due dates, priorities and projects. The assistant can create tasks from a conversation or meeting, and the user approves them first.
- **Prompt library:** saved prompts with `{variables}`, insertable with `/` slash commands and shareable between spaces.
- **Assistants (personas):** custom assistants, each with its own name, avatar, instructions, model, knowledge and connectors (for example "Bookkeeper", "Travel planner", "Email writer"). Pick one per chat.
- **Templates:** for projects, notes and documents, such as a meeting-notes template or a client project template.
- **Automatic backups:** a daily backup of `data/` with retention, plus one-click export and restore.

### Phase 2: Knowledge and memory
- **Knowledge bases with RAG:** chunk and embed files using an Ollama embedding model (for example `nomic-embed-text`) and store the vectors locally (SQLite is fine). Answers must include **citations** that open the exact passage in the preview panel. Re-index when files change.
- **Memory:** long-term facts about the user (preferences, people, recurring details), stored per space. The memory page shows what's remembered and lets the user edit, delete or turn it off. The assistant proposes a memory and the user confirms it.
- **Conversation branching:** editing a message creates a branch, with a branch switcher like ChatGPT or Claude.
- **Side-by-side model comparison:** send the same prompt to two or three models and pick the best answer.
- **Canvas / artifacts:** open a long answer as a document or code that the user and the AI edit together in the side panel, with version history.
- **Summaries:** one click to summarize a chat, project or folder into a note.

### Phase 3: Voice agent (high priority for this person)
- **Hands-free voice conversation** with interruptions: the user can talk over the assistant and it stops speaking.
- **Push-to-talk** and an optional **wake word**.
- **Offline, natural voices:** local speech-to-text with **faster-whisper**, and local text-to-speech with **Piper** or **Kokoro**, falling back to the browser voices. Let the user choose voice, speed and language.
- **Voice works across the app:** creating tasks, notes and calendar events by voice, and asking about meetings by voice, all go through the same tools. Actions still need confirmation, which can be given by voice ("yes, send it").
- **Install as an app on a phone (PWA)**, with a large talk button for mobile.
- Voice notes received from Telegram or WhatsApp are transcribed and answered (see phase 4).

### Phase 4: Messaging connectors (talk to the assistant from anywhere)
Each connector should work in two directions:
- **as a channel:** the user messages the assistant from that app and gets answers, including voice notes
- **as a tool:** the assistant reads, searches or drafts messages, and **every send requires approval**

Build an adapter pattern so new channels are easy to add. Restrict each bot to the user's own account or number by default.

For each service, **check the current official documentation** before building, prefer official APIs, explain to me what the setup involves (accounts, costs, approvals), and don't invent endpoints:
- **Telegram:** Bot API (start here, it's the easiest)
- **WhatsApp:** the official WhatsApp Business Cloud API (Meta). Explain the requirements: a Meta business account, a phone number, and possibly costs. Don't use unofficial WhatsApp Web libraries by default, because they can get a number banned. If you offer them, make them a clearly labeled opt-in.
- **Signal:** via `signal-cli` or `signal-cli-rest-api`, run locally (Docker is fine), with clear setup steps
- **Email:** IMAP/SMTP for any provider, plus Gmail and Outlook. Unified inbox search, summaries, and draft replies for approval.
- **SMS:** Twilio (optional)
- **Slack**, **Discord** and **Microsoft Teams** (if it's practical for one person's account)

Note that inbound webhooks (WhatsApp, Twilio and similar) need a public HTTPS URL. Explain the options (Tailscale Funnel on an allowed port, or a polling alternative where the service offers one) and ask me before exposing anything to the internet.

### Phase 5: Meetings, read.ai and productivity connectors
- **read.ai:** research read.ai's **current** integration options (API, webhooks, Zapier, or its export and integration targets such as email, Notion or Google Drive). Build the most reliable option available and tell me what you found. If there's no direct API, build an import path: a webhook endpoint, or watching an email inbox or folder for transcripts.
- **Meetings hub:** every meeting (read.ai, plus manual uploads of transcripts and recordings, which get transcribed with Whisper) becomes an organized record with title, date, attendees, summary, decisions, **action items turned into tasks**, and links to the right project and space. The meeting history is searchable, and the user can chat with any meeting or across meetings ("What did we decide with Client X in October?").
- **Calendar:** Google Calendar and Outlook (Microsoft 365 already exists). Include a daily agenda view.
- **Documents and storage:** Google Drive, Dropbox and OneDrive (the existing one).
- **Notes and tasks apps:** Notion and Todoist, optionally Trello, Asana and Apple Reminders (via CalDAV if possible).
- **Business:** QuickBooks (existing), Stripe, HubSpot or a simple built-in contacts/CRM, and Calendly.
- **Contacts:** a built-in contacts book that links people to meetings, emails, chats and tasks.
- **MCP (Model Context Protocol) client support**, so many more tools can be plugged in later without new code. Explain it to me simply.

### Phase 6: Agents and automation
- **Agent mode:** a multi-step agent that plans, uses several tools and shows its steps, with a stop button and approval before any action that changes data.
- **Scheduled tasks**, for example:
  - a **morning briefing** (agenda, important emails and messages, tasks due, yesterday's meeting action items), sent to the app and optionally to Telegram or WhatsApp, and readable aloud
  - a weekly review per space
- **Rules:** for example "when a read.ai meeting arrives tagged with a client, file it in that client's project and create the tasks".
- **Deep research mode:** a multi-search web research workflow that produces a cited report saved as a note.
- **Sandboxed code runner:** Python for data, charts and file conversions, with clear limits.
- Optionally, **image generation** through a local tool (ComfyUI or AUTOMATIC1111) if it's installed. Tell me if it's worth it on this machine.

## Quality, security and privacy
- Everything stays local unless a connector is used. Store secrets only in the app's `data/` folder with restricted file permissions, and never commit them (`.gitignore`).
- Any action that sends, posts, pays, deletes or creates something outside the app needs explicit approval, showing exactly what will happen.
- Keep an **activity log** of what each connector and agent did.
- Handle a missing or unavailable model, connector or Ollama gracefully, with clear, friendly messages.
- Keep the code organized into modules, without one giant file. Use a Python virtual environment and a `requirements.txt` if you need dependencies. Keep the install to one command plus a start script.
- Test each phase in a real browser with Playwright (including on a phone-sized screen), and against a mock Ollama where useful. Tell me honestly what you tested and what you couldn't test, such as live WhatsApp or read.ai accounts.

## Deliverables
- The app in `ollama-studio-[name]/`, running on port [9100] and published on Tailscale port [8444].
- A `README.md` written for a beginner: install, start, open it on a phone, and back up.
- A **setup guide for every connector**: step by step, with what to click, what it costs, and how to test it.
- A start script, plus a way to run it automatically at boot (a systemd service on Linux, or a Startup-folder shortcut or Task Scheduler entry on Windows). Ask me which OS this machine runs.
- At the end of each phase, a short summary: what's new, how to use it, what's left, and any decision you need from me.

## Before you start, ask me
1. The person's name or the app name, and preferred colors or a logo.
2. Which operating system the machine runs (Windows, macOS or Linux).
3. Which messaging apps and services they actually use, so you can prioritize.
4. Whether they have a read.ai plan with integrations or an API, and which email and calendar provider they use.
5. Whether anything may be reachable from the public internet (needed for some webhooks), or whether it should stay Tailscale-only.
