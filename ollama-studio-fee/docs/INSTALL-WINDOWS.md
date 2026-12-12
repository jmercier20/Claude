# Installing Fee Studio on Windows — step by step

About 15 minutes. Nothing here touches Ollama Studio, its data, or your other app.
In the steps, **"terminal"** means **PowerShell**: press the Windows key, type `PowerShell`, press Enter.
Type each command, press Enter, and check the result before going on.

---

## Step 1 — Check what's already installed

**1a. Ollama is running.**
```bash
curl.exe http://localhost:11434/api/version
```
✅ You see something like `{"version":"0.x.x"}`.
❌ Error? Start the Ollama app (Start menu → Ollama) and try again.

**1b. Python is installed (3.9 or newer).**
```bash
py --version
```
✅ You see `Python 3.x.x`.
❌ "not recognized"? Install Python from https://www.python.org/downloads/ . On the first installer screen, tick **"Add python.exe to PATH"**. Then close and reopen PowerShell and try again.

**1c. Git is installed** (you probably have it, since Ollama Studio came from the same place).
```bash
git --version
```
❌ Not installed? Use **Option B** in Step 2 instead.

**1d. Port 9100 is free.**
```bash
netstat -ano | findstr :9100
```
✅ **Nothing is printed**: the port is free.
❌ A line appears? Something already uses 9100. Stop here and tell me what it says.

---

## Step 2 — Download Fee Studio into its own folder

Use a **new, separate folder**. Don't use the folder your Ollama Studio runs from: switching branches there could disturb it.

**Option A — with Git (recommended, easy to update later):**
```bash
mkdir C:\Apps
```
```bash
git clone --branch claude/ollama-studio-fee --single-branch https://github.com/jmercier20/Claude.git C:\Apps\FeeStudio
```
(It may ask you to sign in to GitHub: the repository is private.)
The app is now in **`C:\Apps\FeeStudio\ollama-studio-fee`**.

**Option B — without Git:**
1. In the browser, open https://github.com/jmercier20/Claude/tree/claude/ollama-studio-fee (signed in to GitHub).
2. Green **Code** button → **Download ZIP**.
3. Right-click the ZIP → **Extract All…** → choose `C:\Apps\FeeStudio`.
4. The app is in the extracted folder's **`ollama-studio-fee`** subfolder.

---

## Step 3 — Install

1. Open **`C:\Apps\FeeStudio\ollama-studio-fee`** in File Explorer.
2. Double-click **`install.bat`**. If Windows shows "Windows protected your PC", click **More info → Run anyway**.
3. When it asks *"Also install offline speech recognition?"*, press **Y** (recommended for voice, about 300 MB) or **N** (you can install it later by running `install.bat` again).
4. ✅ It ends with **"Done."** Press any key to close.

---

## Step 4 — Start it and create the password

1. Double-click **`start.bat`**. A black window opens. **Keep it open**: closing it stops Fee Studio.
2. In that window, find the line **FIRST-TIME SETUP** and the code under it (like `A1B2-C3D4-E5F6`). The code is also saved in `data\SETUP-CODE.txt`.
3. Your browser opens **http://localhost:9100**. If not, type that address yourself.
4. Enter the **setup code** and choose a **password** (at least 8 characters), twice → **Create password & sign in**.
5. ✅ You see "Good morning/afternoon/evening" and a message box. The bottom-left corner shows a green dot with **Ollama** and a version number.

**Quick test:** type `Hello` and press Enter. An answer should appear.
No models in the list? They're shared with Ollama Studio, so if that app has models, Fee Studio sees them too. Otherwise go to **More → Models** and pull one (for example `qwen3`).

---

## Step 5 — Start automatically when you log in (recommended)

1. Close the black window from Step 4 (this stops the app).
2. Double-click **`autostart-on.bat`**.
3. ✅ It says *"Fee Studio will now start automatically when you log in."* Open http://localhost:9100 to check.

From now on Fee Studio runs in the background with no window. Its log is in `data\server.log`.
To undo: double-click **`autostart-off.bat`**.

---

## Step 6 — Open it on Fee's phone (Tailscale)

**6a. Look first, change nothing:**
```bash
tailscale serve status
```
You should see your two existing apps (ports **8443** and **10000**). **Send me this output before step 6b** if you want me to double-check.

**6b. Publish Fee Studio on its own port, 8444:**
```bash
tailscale serve --bg --https=8444 9100
```
✅ It prints the new address, like `https://your-pc.your-tailnet.ts.net:8444/`.
❌ An error about the port? **Stop** and send me the message. Don't try other ports or commands.

**6c. Check that nothing else changed:**
```bash
tailscale serve status
```
✅ 8443 and 10000 are exactly as before, plus the new **8444 → 9100** line.

Never run `tailscale serve reset` (it removes your other apps). To remove only Fee Studio: `tailscale serve --https=8444 off`.

**6d. On the phone:**
1. Install the **Tailscale** app and sign in with an account in your tailnet (Fee's own account, or share the computer with Fee from the Tailscale admin page).
2. Open the address from 6b in Safari or Chrome and sign in with the Fee Studio password.
3. Add it to the home screen: Safari → Share → **Add to Home Screen**, or Chrome → ⋮ → **Add to Home screen**.

**Optional, no password on Fee's own devices:** in Fee Studio → **Settings → Security → Tailscale sign-in**, tick the box and keep only Fee's Tailscale account in the list.

---

## Step 7 — First things to set up in the app (5 minutes)

1. **Settings → General:** "Your name" (for the greeting) and the default model.
2. Sidebar **Personal ▾ → Personal settings…**: instructions for personal chats. Do the same for **Business** (for example, company name, tone and currency).
3. **Settings → Backups & data:** the daily backup is already on. Click **Back up now** once to see it work.
4. **More → Memory → Import:** bring in what Claude remembers about Fee (paste it, or choose Claude's export .zip). Review the list and choose Personal or Business for each item.
5. **More → Travel days:** add the trips from the last 12 months.
6. **Outlook (mail, calendars, Teams):** connect Microsoft 365 once: follow the *Microsoft 365* section of `docs/CONNECTORS.md` (about 10 minutes, free). Sign in once on the computer and once on the phone (sign-in is remembered per browser). Then click **Outlook** in the sidebar.

---

## Updating later

You don't need to stop anything first. The update only replaces program files, and your data in `data\` is kept.
```bash
cd C:\Apps\FeeStudio
```
```bash
git pull
```
Then restart Fee Studio. With autostart, sign out of Windows and back in. Otherwise close the black window and run `start.bat` again.

## If something goes wrong

| What you see | What to do |
|---|---|
| `install.bat`: "Python 3.9+ is required" | Do Step 1b, then run `install.bat` again |
| Browser: "This site can't be reached" on localhost:9100 | Fee Studio isn't running. Run `start.bat` and read the black window |
| "Port 9100 is already in use" | It's probably already running (autostart). Just open http://localhost:9100 |
| Yellow banner "Ollama isn't answering" | Start the Ollama app. Notes and tasks still work meanwhile |
| Lost the setup code | Open `data\SETUP-CODE.txt` in the app folder |
| Forgot the password | In PowerShell, in the app folder: `.venv\Scripts\python server.py --set-password` |
| Phone can't open the :8444 address | Is Tailscale on and signed in on the phone? Does `tailscale serve status` show 8444? |
