# Connector setup guide

Connectors are switched on and off **per space** (sidebar → More → Connectors, or the plug button in the message box). Switch on Microsoft 365 in *Business* only and it is never used in *Personal*.
Only "tool-capable" models can use connectors (for example qwen3, llama3.1/3.2, mistral or gpt-oss).
Anything that sends, creates or changes something outside the app asks for your approval first.

More connectors (Telegram, WhatsApp, Signal, email, Google, read.ai…) arrive in later phases. Each will get a section here.

---

## Built-in (no setup, free)

| Connector | What it does | How to test |
|---|---|---|
| **Calculator & clock** | Exact math, today's date and time | Ask "What is 17.5% of 2,340?" |
| **Files library** | Searches and reads the files in the current space | Upload a PDF, then ask "What does my lease say about pets?" |
| **Tasks & notes** | Lists and searches your tasks and notes, and *proposes* new ones (you approve each one) | Ask "Add a task to call the accountant on Friday" → approve the card |
| **Stay tracker** | Schengen 90/180 and USA 182-day counts, checks planned trips, *proposes* saving trips (you approve) | With the Travel planner: "Can I spend May 1–20 in Portugal?" |
| **Web search & fetch** | DuckDuckGo search and reading web pages (via your computer, no account) | Ask "Search the web for today's CAD to EUR rate" |

## Microsoft 365 (Outlook mail, calendar, contacts, OneDrive)

**Cost:** free (uses your existing Microsoft 365 account). **Time:** about 10 minutes.

1. Go to [entra.microsoft.com](https://entra.microsoft.com) → *Applications* → *App registrations* → **New registration**.
   - Name: `Fee Studio`. Supported accounts: *Accounts in any organizational directory and personal Microsoft accounts* (or your organization only).
   - Redirect URI: platform **Single-page application (SPA)**, URL exactly as shown in Fee Studio's setup dialog (for example `https://<computer>.<tailnet>.ts.net:8444/oauth-callback.html`). Add `http://localhost:9100/oauth-callback.html` too if you also use it on this computer.
2. *API permissions* → *Add a permission* → *Microsoft Graph* → *Delegated*: `Mail.Read`, `Mail.Send`, `Calendars.ReadWrite`, `Files.Read.All`, `Contacts.Read`, `User.Read`.
3. Copy the **Application (client) ID** into Fee Studio → Connectors → Microsoft 365 → *Set up*, then **Save & connect** and sign in.

**What you get:** the assistant tools above, plus the **Outlook** section in the sidebar (mail, all calendars, Teams meetings).

**Already connected before December 2026?** One permission was added (`Calendars.Read.Shared`, for calendars other people share with you). Add it in Entra (step 2), then in Fee Studio: Connectors → Microsoft 365 → *Set up* → **Reconnect**.

**Test:** "What's on my calendar tomorrow?" Then "Draft an email to me with that list". You'll be asked to approve before anything is sent.
The sign-in is remembered **per browser**: sign in once on each device that should use it.

## QuickBooks Online (read-only)

**Cost:** free developer account. Production access needs Intuit's app review. **Time:** 15 minutes.

1. Sign in at [developer.intuit.com](https://developer.intuit.com) → *Dashboard* → **Create an app** → *QuickBooks Online and Payments*, scope **Accounting**.
2. *Keys & credentials* → *Redirect URIs* → add the URL shown in Fee Studio's setup dialog (`…/integrations/quickbooks/callback`).
3. Paste the **Client ID** and **Client Secret** into Fee Studio (the secret is stored only in `data\integrations.json`), choose *Sandbox* to try it, then **Save & connect**.

**Test:** "Show my profit and loss for last month." Fee Studio can only *read* from QuickBooks.

## Custom webhooks & APIs (Zapier, Make, n8n, Power Automate…)

Each entry becomes a tool. Example: a Zapier "Catch Hook" URL that adds a Trello card.
**Cost:** depends on the service (Zapier's free plan includes a limited number of tasks per month).
Leave *Ask me before each call* ticked for anything that changes data.
