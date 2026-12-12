#!/usr/bin/env python3
"""Tests for excel.py (needs openpyxl).   python tests/test_excel.py"""
import io
import os
import sys
import zipfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import openpyxl  # noqa: E402
import excel  # noqa: E402

results, failed = [], False


def t(name):
    def deco(fn):
        global failed
        try:
            fn()
            results.append(f"ok   {name}")
        except Exception as e:
            failed = True
            results.append(f"FAIL {name}: {type(e).__name__}: {e}")
        return fn
    return deco


def wb_of(data, values=False):
    return openpyxl.load_workbook(io.BytesIO(data), data_only=values)


BUDGET = {"sheets": [
    {"name": "Budget 2027", "columns": [{"header": "Month", "width": 14}, {"header": "Income", "format": "currency"}, {"header": "Expenses", "format": "currency"}, {"header": "Net", "format": "currency"}],
     "rows": [["Jan", 5000, 3200, "=B2-C2"], ["Feb", 5200, 3100, "=B3-C3"], ["Mar", 4800, 3900, "=B4-C4"]],
     "totals": {"columns": ["Income", "Expenses", "Net"], "func": "SUM", "label": "Total"}, "filter": True,
     "conditional": [{"range": "D2:D4", "rule": "negative"}]},
    {"name": "Notes", "columns": ["Item", "Comment"], "rows": [["Rent", "due on the 1st"]]},
]}


@t("create: sheets, headers, formats, live formulas, totals, frozen header, filter")
def _():
    data, summary = excel.build(BUDGET)
    wb = wb_of(data)
    ws = wb["Budget 2027"]
    assert [c.value for c in ws[1]] == ["Month", "Income", "Expenses", "Net"]
    assert ws["D2"].value == "=B2-C2", ws["D2"].value
    assert ws["A5"].value == "Total" and ws["B5"].value == "=SUM(B2:B4)", (ws["A5"].value, ws["B5"].value)
    assert ws["B2"].number_format == '"$"#,##0.00'
    assert ws.freeze_panes == "A2" and ws.auto_filter.ref == "A1:D4"
    assert ws["A1"].font.b
    assert "Notes" in wb.sheetnames and "Created" in summary


@t("create: calculated values are stored with the formulas (previews show numbers)")
def _():
    data, _ = excel.build(BUDGET)
    v = wb_of(data, values=True)["Budget 2027"]
    assert v["D2"].value == 1800 and v["D4"].value == 900, (v["D2"].value, v["D4"].value)
    assert v["B5"].value == 15000 and v["D5"].value == 4800, (v["B5"].value, v["D5"].value)
    f = wb_of(data)["Budget 2027"]
    assert f["B5"].value == "=SUM(B2:B4)", "still a live formula"


@t("calculator: AVERAGE, MIN, MAX, ROUND, IF, percentages, cross-sheet, unknown functions left to Excel")
def _():
    spec = {"sheets": [{"name": "S", "rows": [[10, 20, 30], ["=AVERAGE(A1:C1)", "=MAX(A1:C1)-MIN(A1:C1)", "=ROUND(A1/3,2)"], ['=IF(A1>5,"big","small")', "=A1*15%", "=VLOOKUP(1,A1:C1,2,FALSE)"]]},
                       {"name": "T", "rows": [["=S!A1+S!B1"]]}]}
    data, _ = excel.build(spec)
    v = wb_of(data, values=True)
    s = v["S"]
    assert s["A2"].value == 20 and s["B2"].value == 20 and s["C2"].value == 3.33, (s["A2"].value, s["B2"].value, s["C2"].value)
    assert s["B3"].value == 1.5, s["B3"].value
    assert v["T"]["A1"].value == 30
    assert s["C3"].value is None, "VLOOKUP is left for Excel to calculate"


def sample():
    return excel.build(BUDGET)[0]


@t("edit: never changes the original bytes; returns a new file")
def _():
    src = sample()
    before = bytes(src)
    out, done, warnings, fmt = excel.edit(src, "budget.xlsx", [{"op": "set_cells", "sheet": "Budget 2027", "cells": {"B2": 6000}}])
    assert src == before and out != src and fmt == "xlsx"
    v = wb_of(out, values=True)["Budget 2027"]
    assert v["B2"].value == 6000 and v["D2"].value == 2800 and v["B5"].value == 16000, (v["B2"].value, v["D2"].value, v["B5"].value)


@t("edit: add a calculated column filled down (VAT 15%)")
def _():
    out, done, *_ = excel.edit(sample(), "b.xlsx", [{"op": "add_column", "sheet": "Budget 2027", "header": "VAT", "formula": "B{r}*0.15", "format": "currency", "last_row": 4}])
    ws = wb_of(out)["Budget 2027"]
    assert ws["E1"].value == "VAT" and ws["E2"].value == "=B2*0.15" and ws["E4"].value == "=B4*0.15" and ws["E5"].value is None
    assert wb_of(out, values=True)["Budget 2027"]["E2"].value == 750
    assert "Added column E" in done[0], done


@t("edit: append rows, insert/delete rows and columns, rename/add/delete sheet")
def _():
    out, done, *_ = excel.edit(sample(), "b.xlsx", [
        {"op": "append_rows", "sheet": "Notes", "rows": [["Insurance", "yearly"], ["Phone", "monthly"]]},
        {"op": "insert_rows", "sheet": "Notes", "at": 2, "count": 1},
        {"op": "delete_rows", "sheet": "Notes", "at": 2, "count": 1},
        {"op": "insert_columns", "sheet": "Notes", "at": "B", "count": 1},
        {"op": "delete_columns", "sheet": "Notes", "at": "B", "count": 1},
        {"op": "rename_sheet", "sheet": "Notes", "new_name": "To do"},
        {"op": "add_sheet", "name": "Extra", "columns": ["A", "B"], "rows": [[1, 2]]},
        {"op": "delete_sheet", "sheet": "Extra"},
    ])
    wb = wb_of(out)
    assert wb.sheetnames == ["Budget 2027", "To do"], wb.sheetnames
    ws = wb["To do"]
    assert [ws["A2"].value, ws["A3"].value, ws["A4"].value] == ["Rent", "Insurance", "Phone"], [ws["A2"].value, ws["A3"].value, ws["A4"].value]
    assert len(done) == 8


@t("edit: sort by a column (values only); refuses when rows contain formulas")
def _():
    data, _ = excel.build({"sheets": [{"name": "Sales", "columns": ["Client", "Amount"], "rows": [["B", 50], ["A", 300], ["C", 120]]}]})
    out, done, *_ = excel.edit(data, "s.xlsx", [{"op": "sort", "sheet": "Sales", "column": "Amount", "descending": True}])
    ws = wb_of(out)["Sales"]
    assert [ws[f"B{r}"].value for r in (2, 3, 4)] == [300, 120, 50]
    try:
        excel.edit(sample(), "b.xlsx", [{"op": "sort", "sheet": "Budget 2027", "column": "Net"}])
        raise AssertionError("should refuse")
    except ValueError as e:
        assert "formulas" in str(e)


@t("edit: filter rows to a new sheet, find & replace, format range, totals, freeze, widths")
def _():
    data, _ = excel.build({"sheets": [{"name": "Sales", "columns": ["Client", "Region", "Amount"], "rows": [["Acme", "East", 500], ["Beta", "West", 90], ["Core", "East", 250]]}]})
    out, done, *_ = excel.edit(data, "s.xlsx", [
        {"op": "filter_to_sheet", "sheet": "Sales", "column": "Amount", "operator": ">", "value": 100, "new_sheet": "Big deals"},
        {"op": "find_replace", "sheet": "Sales", "find": "East", "replace": "Est"},
        {"op": "format_range", "sheet": "Sales", "range": "C2:C4", "number_format": "currency", "fill": "yellow", "bold": True},
        {"op": "add_totals", "sheet": "Sales", "columns": ["Amount"]},
        {"op": "freeze_header", "sheet": "Sales"},
        {"op": "set_width", "sheet": "Sales", "widths": {"A": 30}},
    ])
    wb = wb_of(out)
    big = wb["Big deals"]
    assert [big["A2"].value, big["A3"].value, big["A4"].value] == ["Acme", "Core", None]
    s = wb["Sales"]
    assert s["B2"].value == "Est" and s["C2"].number_format == '"$"#,##0.00' and s["C2"].font.b
    assert s["C5"].value == "=SUM(C2:C4)" and wb_of(out, values=True)["Sales"]["C5"].value == 840
    assert s.freeze_panes == "A2" and s.column_dimensions["A"].width == 30


@t("edit: a wrong step gives a clear message (which step, why)")
def _():
    try:
        excel.edit(sample(), "b.xlsx", [{"op": "set_cells", "sheet": "Nope", "cells": {"A1": 1}}])
        raise AssertionError("should fail")
    except ValueError as e:
        assert "Step 1" in str(e) and "No sheet named" in str(e), str(e)


@t("inspect: warns when charts / images would be lost")
def _():
    from openpyxl.chart import BarChart, Reference
    wb = openpyxl.Workbook(); ws = wb.active
    for r in [["a", 1], ["b", 2]]:
        ws.append(r)
    ch = BarChart(); ch.add_data(Reference(ws, min_col=2, min_row=1, max_row=2)); ws.add_chart(ch, "D2")
    buf = io.BytesIO(); wb.save(buf)
    info = excel.inspect(buf.getvalue(), "chart.xlsx")
    assert info["warnings"] and "charts" in info["warnings"][0], info
    assert not excel.inspect(sample(), "b.xlsx")["warnings"]


@t("CSV: edited CSV stays a CSV (formula results written as values)")
def _():
    src = "name,qty,price\nPens,10,1.5\nPads,4,3\n".encode()
    out, done, warnings, fmt = excel.edit(src, "stock.csv", [{"op": "add_column", "header": "Total", "formula": "B{r}*C{r}"}])
    assert fmt == "csv"
    lines = out.decode("utf-8-sig").strip().splitlines()
    assert lines[0] == "name,qty,price,Total" and lines[1].endswith(",15.0") and lines[2].endswith(",12"), lines


@t("read: values, formulas and a text summary for the assistant")
def _():
    r = excel.read(sample(), "b.xlsx", sheet="Budget 2027")
    s = r["sheets"][0]
    assert s["rows"][1][3] == {"v": 1800, "f": "=B2-C2"}, s["rows"][1][3]
    assert "D5=4800 [=SUM(D2:D4)]" in r["text"], r["text"][:400]


@t("the file is a valid xlsx zip that Excel/LibreOffice can open (structure check)")
def _():
    z = zipfile.ZipFile(io.BytesIO(sample()))
    assert z.testzip() is None and "xl/workbook.xml" in z.namelist()
    assert b'fullCalcOnLoad="1"' in z.read("xl/workbook.xml")


print("\n".join(results))
sys.exit(1 if failed else 0)
