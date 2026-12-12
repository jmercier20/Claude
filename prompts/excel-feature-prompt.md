# Prompt: add "create and edit Excel files" to a studio

> **How to use:** paste everything below the line into a new Claude Code session on the `jmercier20/Claude` repo.
> Fill in the **one** bracket first:
> - Ollama Studio: `[APP]` = `ollama-studio` on branch `claude/intelligent-wozniak-2ae8t6`
> - Fee Studio: `[APP]` = `ollama-studio-fee` on branch `claude/ollama-studio-fee`

---

## Goal

In the app in the folder **`[APP]/`** (check out its branch first), add the ability for the assistant to **create new Excel files and edit existing ones** from the chat. For example:
- "Make a 2027 budget with monthly columns and totals."
- "In sales.xlsx, add a VAT column at 15% and sort by amount."

## Rules

1. **Change only what this feature needs.** The owner likes the app as it is. Don't refactor, restyle, rename or "improve" anything else. Keep edits to existing files to the minimum hooks (a menu item, a route, a plugin entry), and put new code in new files.
2. **Read the app first** and follow its own patterns: how connectors/plugins and tools are defined (`public/js/plugins.js`), how files are stored (`storage.py`, the "files" store with blobs), how the Files page and preview work (`public/js/pages.js`, `files.js`), the private request header the app uses for POSTs (`X-OS-Client` or `X-Fee-Client`; check `db.js`), spaces, and approval cards for write actions.
3. Everything stays **offline and on this PC**. No cloud services.
4. **Never overwrite or delete a user's file.** Edits always produce a **new version** saved next to the original.
5. Windows is the target OS (the owner uses `install.bat` / `start.bat`). Code must also run on Linux for the tests.

## How it should work

- **The model never writes .xlsx bytes itself.** It calls tools with structured JSON, and the **server builds the real file** with **openpyxl**. That guarantees valid files.
- **openpyxl is an optional add-on:** add `requirements-excel.txt` (`openpyxl>=3.1`). Add one optional question to `install.bat`, following the existing voice/CAD questions: *"Also install Excel tools (create and edit spreadsheets, about 1 MB)"*. If it's missing, the tools return a clear message saying how to install it.
- **New server module `excel.py`**, routed from `server.py` like the other modules (signed-in only, POSTs require the app's private header), with endpoints such as:
  - `POST /integrations/excel/create`: build a workbook from a JSON spec, returning the .xlsx bytes plus a summary.
  - `POST /integrations/excel/edit`: take the original file and a list of operations, return a **new** .xlsx plus a change summary.
  - `POST /integrations/excel/read`: return selected cells, ranges or sheets as JSON or text (for questions about a workbook).

### Workbook spec (create)

Sheets with:
- name
- columns: header, width, number format such as currency / % / date / integer / text
- rows
- cells that can be values **or Excel formulas** (strings starting with `=`, kept as live formulas)
- formatting:
  - bold header row
  - freeze panes
  - auto-filter
  - fill colour per row or column
  - borders
  - totals row (`=SUM(...)` etc.)
  - simple conditional formatting (for example negative numbers in red)

### Edit operations (edit)

- add sheet, rename sheet, delete sheet
- set cell / range values
- append rows, insert rows / columns, delete rows / columns
- add a calculated column (a formula filled down)
- sort by column
- filter rows by a condition into a new sheet
- find and replace
- format range
- add totals row
- freeze header

Each operation is validated, and the summary lists what changed (for example "Added column F 'VAT' = C×15% (rows 2–48); sorted by Amount, descending").

### Assistant tools (a new connector)

Add a connector, for example **"Excel spreadsheets"**, with tools:
- `create_spreadsheet`
- `edit_spreadsheet` (by file id or name from the Files library)
- `read_spreadsheet`
- `list_spreadsheets`

Give each tool a clear JSON schema and a short description the model can follow. **Creating a new file** can happen without asking. **Editing** shows the existing approval card (file name plus the list of operations) before running. Results are saved into the **Files** library in the same space, project and folder as the original (for a new file: the current chat's), named:
- `<name> (edited).xlsx`, then `(edited 2)`, and so on
- or the model's chosen name for new files

The chat shows the result with **Preview**, **Download** and **Open in Files** buttons.

### Limits to handle honestly

- **openpyxl doesn't keep charts, images or pivot tables** when it edits a file. Before editing a workbook that contains any, warn in the approval card ("charts/images in this file won't be kept in the edited copy").
- **Formulas aren't calculated by openpyxl.** The file recalculates when opened in Excel. For the in-app preview and the change summary, compute simple results where reasonable, or say "calculated when opened in Excel".
- Support `.xlsx` (and `.xlsm` read-only). For `.xls` or `.csv` input, convert to `.xlsx` for the edited version and say so.

### Also add

- A **"Spreadsheet assistant"** persona: clear instructions, uses only the Excel connector plus the calculator. Add it once for existing installs (look at how the app adds other built-in assistants without duplicating them).
- A short **README** section and an **INSTALL-WINDOWS.md** section (how to install the add-on, how to use it, the limits).
- **Bump the app version** in both `config.py` and `APP_VERSION` in `public/js/app.js`, so the "restart needed" banner appears after updating.

## Testing (required before you finish)

- Python tests for `excel.py`: create with formulas, formats and multiple sheets; every edit operation; the original file unchanged (compare bytes); edited file opens with openpyxl; formulas kept as formulas; the chart/image warning detected.
- A browser test in the app's existing test style (`tests/run_e2e.py` with the mock Ollama). Extend the mock so a prompt triggers `create_spreadsheet` / `edit_spreadsheet` tool calls. Check:
  - the approval card for edits
  - the new version appears in Files with a preview
  - download works
  - the original is untouched
  - a clear message when openpyxl is missing
  - no JavaScript errors
- Re-run the app's existing test suites and make sure they all still pass.
- Tell the owner honestly what was tested and what wasn't (for example: not opened in real Excel).

## When done

Commit on the app's branch and push. Give the owner **simple Windows install steps**: `git pull`, run `install.bat` and answer **Y** to Excel tools (or the one-line pip command), restart, Ctrl+F5. Give one example request to try.
