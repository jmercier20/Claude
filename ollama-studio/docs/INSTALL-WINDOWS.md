# Installing Ollama Studio on Windows

**"Terminal"** means **PowerShell**: press the Windows key, type `PowerShell`, press Enter.
Type one command at a time, press Enter, and check the result before going on.

Pick **A** if you already run Ollama Studio. Pick **B** for a first install.

---

## A. Upgrade your existing Ollama Studio (keeps all your data)

Your chats, projects, files and settings stay as they are. The new version opens them automatically.

**1. Stop the running Ollama Studio.**
Close its black window, or press **Ctrl+C** in it.

**2. Get the new version.** In the terminal, go to the folder you cloned. If you don't remember where it is, find the folder that contains `ollama-studio`:
```bash
cd C:\path\to\Claude
```
```bash
git pull
```
✅ It lists the files that changed.

**3. Install (once).**
Open the `ollama-studio` folder in File Explorer and double-click **`install.bat`**.
- If Windows says "Windows protected your PC": click **More info → Run anyway**.
- When it asks about **offline speech recognition**, press **Y** (recommended: voice chat and Telegram voice notes, about 300 MB) or **N**.
- ✅ It ends with **"Done."**

**4. Start it and create your password.**
1. Double-click **`start.bat`**. A black window opens. Keep it open.
2. In that window, find **FIRST-TIME SETUP** and the code under it (like `A1B2-C3D4-E5F6`). The code is also in `data\SETUP-CODE.txt`.
3. The browser opens **http://localhost:9000**. Enter the code and choose a password (8+ characters).
4. ✅ Your old chats and projects are there, in the **Personal** space.

**5. Your other devices.** Nothing to change in Tailscale: the same address as before still works. Open it, sign in once with the new password, and you stay signed in for 6 months.

**6. Start automatically at login (optional).** Close the black window, then double-click **`autostart-on.bat`**.

That's it. Skip to **C. First things to try**.

---

## B. First install

**1. Check the basics.**
```bash
curl.exe http://localhost:11434/api/version
```
✅ Shows `{"version":...}` (Ollama is running). ❌ Start the Ollama app first.
```bash
py --version
```
✅ Shows `Python 3.9` or newer. ❌ Install Python from https://www.python.org/downloads/ and tick **"Add python.exe to PATH"** on the first screen.
```bash
netstat -ano | findstr :9000
```
✅ Prints nothing (port 9000 is free).

**2. Download.**
```bash
git clone --branch claude/intelligent-wozniak-2ae8t6 --single-branch https://github.com/jmercier20/Claude.git C:\Apps\Claude
```
The app is in **`C:\Apps\Claude\ollama-studio`**. Without Git: on GitHub, open that branch, then **Code → Download ZIP** and extract it.

**3. Install, start and create your password:** same as **A**, steps 3, 4 and 6.

**4. Open it on your phone or another computer (Tailscale).** Look first, change nothing:
```bash
tailscale serve status
```
Then publish Ollama Studio on a port that is **not** already in that list (here 10000):
```bash
tailscale serve --bg --https=10000 9000
```
Open `https://<computer-name>.<tailnet>.ts.net:10000` on the other device. Never run `tailscale serve reset`, because it removes your other apps too.

---

## C. First things to try (5 minutes)

1. **Settings → General:** your name and default model.
2. Sidebar **Personal ▾:** switch to **Business** and set its instructions (company name, tone, currency).
3. **Meetings → read.ai setup:** connect read.ai (see below), or **Import meeting** to try it with a transcript.
4. **Whiteboards → Draw with AI:** "Flowchart of our client onboarding".
5. **More → Connectors → Telegram:** chat with your assistant from your phone (2 minutes, free).
6. **Ctrl+K:** search everything.
7. **More → Security:** run the security check-up (see below).

### Security check-up (this PC, Ollama Studio and Fee Studio)

1. Sidebar **More → Security → Settings**:
   - **Fee Studio address:** `http://127.0.0.1:9100` (already filled in).
   - **Fee Studio folder:** click the suggested folder if one is shown, or type it, for example `C:\Apps\FeeStudio\ollama-studio-fee`.
   - Optional: **Fee Studio password** and **Ollama Studio password**. These turn on the signed-in checks (cookie, forged requests, password strength). They are stored only on this PC.
   - Optional: **test that password guessing gets blocked**. Afterwards, signing in from this PC is blocked for 5 minutes, but devices already signed in keep working.
2. **Run check-up.** It takes about a minute. Some Windows checks (disk encryption) need administrator rights and are shown as *Info* otherwise.
3. Read the **Risk** items first. Each one says what could happen and how to fix it. **Ask the Security advisor** explains the report in plain words.
4. Fix, then run the check-up again to confirm.

### Connecting read.ai

read.ai is on the internet, so it needs an address that reaches **only** the read.ai webhook, not the rest of your app. Tailscale **Funnel** does this.
1. In Ollama Studio: **Meetings → read.ai setup**. Copy the `tailscale funnel …` command it shows and run it in the terminal. The first time, Tailscale may ask you to allow Funnel in its admin page.
2. Type your Funnel address (like `https://my-pc.my-tailnet.ts.net`) in the box. The **webhook URL** updates.
3. In read.ai: **Account settings → Integrations → Webhooks → Add**, and paste the webhook URL. Webhooks need a read.ai Pro plan or higher.
4. Back in Ollama Studio, click **Send a test meeting** to check that your side works. After your next real meeting, the report appears on **Meetings** by itself.
5. Optional: add **filing rules** (for example `acme.com` → Business, tag `client-acme`).

To stop: `tailscale funnel --https=443 --set-path=/hooks/readai off`.

---

## Talking with your assistant (voice)

1. **Once:** close Ollama Studio, run **`install.bat`** and answer **Y** to *offline speech recognition*. It installs Whisper and downloads its speech model, so voice then works offline and privately. Start Ollama Studio again.
2. **Settings → Voice → Test my voice setup.** Say a sentence when asked; every line should turn green.
3. In the message box, click the **🎧 headphones** button and just talk. It listens, answers out loud, then listens again. Tap the bar to interrupt it; **End voice** stops.
4. **Interrupt it by voice:** while it's talking, say **"stop"**, **"wait"** or **"cancel"** (also *arrête*, *attends*). Say **"wait, what about Tuesday?"** and it stops and answers your new question. With a **headset**, choose **Settings → Voice → Interrupt: Any speech**, and it stops as soon as you start talking.

Tips:
- **Microphone access:** if the browser asks, allow it, then use a headset to avoid echo.
- **Recognition language:** set it in **Settings → Voice** (for example `fr-CA`).
- **Offline voice:** pick a voice without "· online" for speech without internet.

## PDF → DXF converter (for LibreCAD)

**Install the CAD tools once** (about 60 MB). Close Ollama Studio, then pick one:
- Double-click **`install.bat`** and answer **Y** to *"Also install CAD tools"*. You can answer N to the voice question if you already have it.
- Or, in PowerShell in the `ollama-studio` folder:
  ```bash
  .venv\Scripts\python -m pip install -r requirements-cad.txt
  ```

Then start Ollama Studio again.

**Use it:**
1. **Files → Upload** your PDF, and click it.
2. In the preview, click the **cube** button (*Convert to DXF*).
3. Pick the page, and rotate it if it's sideways (↺ ↻).
4. **Set the real scale:** click both ends of a dimension you know (for example a wall marked *14.13 m*), type **14.13** and choose **metres**.
5. Choose the layers, click **Convert**, then **Download**.
6. Scans come as a ZIP: unzip it, keep the `.dxf` and the `-scan.png` together, and open the `.dxf` in LibreCAD.

**In LibreCAD:** hide the **SCAN** layer to see only the traced lines, and hide **DETAILS** to see only the walls. Scans need some cleanup, mainly doors, furniture and text. Vector PDFs come out almost perfect.

## Excel: create and edit spreadsheets

**Install the Excel tools once** (about 1 MB). Close Ollama Studio, then pick one:
- Double-click **`install.bat`** and answer **Y** to *"Also install Excel tools"*.
- Or, in PowerShell in the `ollama-studio` folder:
  ```bash
  .venv\Scripts\python -m pip install -r requirements-excel.txt
  ```

Then start Ollama Studio again and press **Ctrl+F5** in the browser.

**Use it:**
- **Ask in chat**, for example *"Make a budget spreadsheet for 2027 with monthly income, expenses and a total row"*, or *"In Budget 2027, add a VAT column at 15%"*. Pick the **📊 Spreadsheet assistant** for best results.
- New files appear in **Files**. Edits always make a **new copy** ("… (edited).xlsx"); you approve each edit first, and the original is never changed.
- **Edit cells yourself:** open a spreadsheet in Files and click the **pencil** button (or **⋯ → Edit cells…**). Type values or formulas, then **Save as new version**.
- **Open in Excel:** click **Download** in the preview, then open the file.

**Limits:** charts, pictures, pivot tables and comments are not kept in the edited copy (you're warned first). Totals are recalculated by Excel when you open the file.

**OneDrive (optional, Microsoft 365):** the assistant can also read and change Excel files directly in OneDrive. Add the **`Files.ReadWrite`** permission to your app registration (see [CONNECTORS.md](CONNECTORS.md)), then on the **Connectors** page click **Disconnect** and **Connect** again on Microsoft 365. Each change asks for approval; OneDrive keeps the old version in its version history.

## Updating later

```bash
cd C:\path\to\Claude
```
```bash
git pull
```
Then restart Ollama Studio. With autostart, sign out of Windows and back in. Otherwise close the black window and run `start.bat`. Your data in `data\` is kept.

## If something goes wrong

| What you see | What to do |
|---|---|
| `install.bat`: "Python 3.9+ is required" | Install Python (step B1), then run `install.bat` again |
| "This site can't be reached" on localhost:9000 | Ollama Studio isn't running. Run `start.bat` and read the black window |
| "Port 9000 is already in use" | It's probably already running (autostart). Just open http://localhost:9000 |
| Yellow banner "Ollama isn't answering" | Start the Ollama app. Notes, tasks, meetings and boards still work meanwhile |
| Lost the setup code | Open `data\SETUP-CODE.txt` |
| Forgot the password | In the `ollama-studio` folder: `.venv\Scripts\python server.py --set-password` |
| read.ai meetings don't arrive | Click **Send a test meeting**. If that works, check the Funnel command and the URL pasted in read.ai |
| Security: "Fee Studio is not running" | Start Fee Studio, or check its address in Security → Settings |
| Can't sign in right after a security check-up | The password-guessing test blocks sign-in from this PC for 5 minutes. Wait, then sign in |
| Talking to the assistant doesn't work | **Settings → Voice → Test my voice setup**: it checks the microphone, speech recognition and voice output, and says what to fix. For private, offline voice, close Ollama Studio, run `install.bat`, answer **Y** to the voice question, and start it again |
| Spreadsheet: "The Excel add-on isn't installed yet" | Close Ollama Studio, run `install.bat`, answer **Y** to "Excel tools", start it again |
| Telegram bot doesn't answer | Connectors → Telegram: is **Bot is on** ticked? The dialog shows the last problem, if any |
