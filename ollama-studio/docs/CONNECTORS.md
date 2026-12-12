# Connector setup guide

Connectors are switched on and off **per space** (sidebar → More → Connectors, or the plug button in the message box). Switch on Microsoft 365 in *Business* only and it is never used in *Personal*.
Only "tool-capable" models can use connectors (for example qwen3, llama3.1/3.2, mistral or gpt-oss).
Anything that sends, creates or changes something outside the app asks for your approval first.


---

## Built-in (no setup, free)

| Connector | What it does | How to test |
|---|---|---|
| **Calculator & clock** | Exact math, today's date and time | Ask "What is 17.5% of 2,340?" |
| **Files library** | Searches and reads the files in the current space | Upload a PDF, then ask "What does my lease say about pets?" |
| **Tasks & notes** | Lists and searches your tasks and notes, and *proposes* new ones (you approve each one) | Ask "Add a task to call the accountant on Friday" → approve the card |
| **Web search & fetch** | DuckDuckGo search and reading web pages (via your computer, no account) | Ask "Search the web for today's CAD to EUR rate" |
| **Memory** | Suggests facts to remember about you (you approve each one); everything is listed on **More → Memory** | Say "Remember that my fiscal year starts in April" |
| **Meetings** | Searches and reads your meetings (read.ai and imported) | Ask "What were the action items from my last Acme meeting?" |
| **Security check-up** | Reads or runs the read-only security check-up of this PC, Ollama Studio and Fee Studio | Pick the **Security advisor** assistant and ask "Is my setup safe?" |

## read.ai (meeting reports, automatic)

**What you need:** a read.ai plan with webhooks (Pro or higher), and Tailscale on this computer.

1. **Meetings → read.ai setup** (or Connectors → Meetings & read.ai → Set up).
2. Run the `tailscale funnel …` command shown there, **once**. It makes **only** the webhook path reachable from the internet, so read.ai can deliver to it. The rest of the app stays private. The first time, Tailscale may ask you to allow Funnel in its admin console.
3. Type your Funnel address (`https://your-pc.your-tailnet.ts.net`) in the dialog, then copy the **webhook URL**.
4. In read.ai: **Account settings → Integrations → Webhooks**, and add the URL. If read.ai shows a **signing secret**, paste it in the dialog so each delivery is verified.
5. Click **Send a test meeting** to check Ollama Studio's side. Each real meeting then appears on **Meetings** after it ends, with summary, action items, questions, topics, chapters, transcript and a link to the read.ai report.
6. **Filing rules** put meetings in the right place automatically. Example: *contains* `acme.com, Acme` → **Business**, tags `client-acme`. The rule matches the title and the participants' names and emails.
7. Optional: **Turn action items into tasks automatically**. Off by default, so you review them with **Create tasks…** on the meeting.

No read.ai webhook? Use **Meetings → Import meeting**. You can paste a transcript, or choose a VTT/SRT/TXT/Word/PDF/JSON file (for example a transcript downloaded from read.ai, Zoom or Teams). Then click **Summarize with AI**.

If the URL leaks, click **New URL** and paste the new one into read.ai. The old one stops working at once.

## Telegram (chat from your phone)

Free, about 2 minutes, and **no public address needed**: Ollama Studio fetches new messages from Telegram itself.

1. In Telegram, talk to **@BotFather** and send `/newbot`. Choose a name and a username ending in `bot`. Copy the **token** it gives you.
2. **Connectors → Telegram → Set up**: paste the token, choose the space and model, tick **Bot is on**, then **Save**.
3. Send your bot `/start 123456`, using the pairing code shown in the dialog. Only paired accounts can use the bot, and the code works once.
4. Chat away. Each Telegram conversation is saved as a chat tagged `#telegram`, so you can continue it in the app. `/new` starts a fresh conversation.
5. **Voice notes** are transcribed on your computer when offline speech recognition is installed (`install.bat` → **Y**).

Telegram needs Ollama Studio to be running (autostart recommended).

## Microsoft 365 (Outlook mail, calendar, contacts, OneDrive)

**Cost:** free (uses your existing Microsoft 365 account). **Time:** about 10 minutes.

1. Go to [entra.microsoft.com](https://entra.microsoft.com) → *Applications* → *App registrations* → **New registration**.
   - Name: `Ollama Studio`. Supported accounts: *Accounts in any organizational directory and personal Microsoft accounts* (or your organization only).
   - Redirect URI: platform **Single-page application (SPA)**, URL exactly as shown in Ollama Studio's setup dialog (for example `https://<computer>.<tailnet>.ts.net:8444/oauth-callback.html`). Add `http://localhost:9000/oauth-callback.html` too if you also use it on this computer.
2. *API permissions* → *Add a permission* → *Microsoft Graph* → *Delegated*: `Mail.Read`, `Mail.Send`, `Calendars.ReadWrite`, `Files.Read.All`, `Files.ReadWrite` (to edit Excel files in OneDrive), `Contacts.Read`, `User.Read`.
3. Copy the **Application (client) ID** into Ollama Studio → Connectors → Microsoft 365 → *Set up*, then **Save & connect** and sign in.

**Test:** "What's on my calendar tomorrow?" Then "Draft an email to me with that list". You'll be asked to approve before anything is sent.
The sign-in is remembered **per browser**: sign in once on each device that should use it.

## QuickBooks Online (read-only)

**Cost:** free developer account. Production access needs Intuit's app review. **Time:** 15 minutes.

1. Sign in at [developer.intuit.com](https://developer.intuit.com) → *Dashboard* → **Create an app** → *QuickBooks Online and Payments*, scope **Accounting**.
2. *Keys & credentials* → *Redirect URIs* → add the URL shown in Ollama Studio's setup dialog (`…/integrations/quickbooks/callback`).
3. Paste the **Client ID** and **Client Secret** into Ollama Studio (the secret is stored only in `data\integrations.json`), choose *Sandbox* to try it, then **Save & connect**.

**Test:** "Show my profit and loss for last month." Ollama Studio can only *read* from QuickBooks.

## Custom webhooks & APIs (Zapier, Make, n8n, Power Automate…)

Each entry becomes a tool. Example: a Zapier "Catch Hook" URL that adds a Trello card.
**Cost:** depends on the service (Zapier's free plan includes a limited number of tasks per month).
Leave *Ask me before each call* ticked for anything that changes data.
