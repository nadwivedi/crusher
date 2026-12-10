import sys, json, re, datetime, os
import openpyxl

# python parse_ramraj_expenses.py "<excel file>" <out folder> [--excel-dates=mm-dd|dd-mm]
#   --excel-dates: how Excel holds the date cells. Default mm-dd: Excel saved 1 April as month 01,
#   day 04 (it shows 01-04-2026 as mm-dd-yyyy), so day and month are swapped back. Use dd-mm when
#   the Excel's date cells are already right. Text dates like 13/4/2026 are always day first.
#   The JSON always holds the date as dd-mm-yyyy.
args = [a for a in sys.argv[1:] if not a.startswith("--")]
opts = dict(a[2:].split("=", 1) for a in sys.argv[1:] if a.startswith("--") and "=" in a)
src, outdir = args[0], args[1]
EXCEL_DATES = opts.get("excel-dates", "mm-dd")
if EXCEL_DATES not in ("mm-dd", "dd-mm"):
    sys.exit("--excel-dates must be mm-dd or dd-mm")
os.makedirs(outdir, exist_ok=True)
wb = openpyxl.load_workbook(src, data_only=True)

MONTHS = {"APRIL": 4, "MAY": 5, "JUNE": 6, "JULY": 7, "AUGUST": 8, "SEPTEMBER": 9,
          "OCTOBER": 10, "NOVEMBER": 11, "DECEMBER": 12, "JANUARY": 1, "FEBRUARY": 2, "MARCH": 3}


def num(v):
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return v
    s = str(v).replace(",", "").strip()
    try:
        return float(s) if "." in s else int(s)
    except ValueError:
        return None


def parse_date(v, month):
    """A date cell from the Excel. Cells Excel saved as dates follow --excel-dates; text dates
    like '13/4/2026' (which Excel could not read as a date) are day first."""
    if isinstance(v, datetime.datetime):
        if EXCEL_DATES == "mm-dd":
            # Excel read "01-04-2026" (1 April, written day first) as month 01, day 04
            return datetime.date(v.year, v.day, v.month) if v.day <= 12 else None
        return datetime.date(v.year, v.month, v.day)
    if isinstance(v, str) and re.match(r"^\s*\d{1,2}[/-]\d{1,2}[/-]\d{4}\s*$", v):
        d, m, y = map(int, re.split(r"[/-]", v.strip()))
        return datetime.date(y, m, d)
    return None


summary = []
for ws in wb:
    key = ws.title.split()[0].upper()
    month = MONTHS[key]
    year = 2026 if month >= 4 else 2027
    entries, flags = [], []
    cur = None
    sheet_total = None
    for rownum, r in enumerate(ws.iter_rows(values_only=True), start=1):
        r = list(r) + [None] * 8
        sr, dt, vno, name, cash, pp, total = r[:7]
        if isinstance(sr, str) and sr.strip().lower().startswith("sr"):
            continue
        if isinstance(name, str) and "according to my knowledge" in name.lower():
            sheet_total = num(total)
            continue
        d = parse_date(dt, month)
        if dt is not None and d is None:
            flags.append(f"row {rownum}: could not read date {dt!r}")
        if d:
            if d.month != month:
                flags.append(f"row {rownum}: date {d} is outside {key}")
            cur = d
        name = (str(name).strip() if name is not None else "")
        name = re.sub(r"\s+", " ", name)
        c, t = num(cash), num(total)
        if not name and c is None and t is None:
            continue
        if t is None and c is not None:
            flags.append(f"row {rownum}: SKIPPED - cash {c} written but no total (sheet total leaves it out) - '{name}'")
            continue
        amount = t
        ptxt = re.sub(r"\s+", " ", str(pp).strip()) if pp is not None and str(pp).strip() else ""
        base = {"date": cur.strftime("%d-%m-%Y") if cur else None, "voucherNo": vno,
                "expenseName": name, "sheetRow": rownum}
        if amount is None:
            flags.append(f"row {rownum}: no amount - '{name}'")
            continue
        if cur is None:
            flags.append(f"row {rownum}: no date - '{name}'")

        # phonepe column: empty -> cash
        if not ptxt:
            if c is not None and t is not None and c != t:
                flags.append(f"row {rownum}: cash {c} but total {t} - '{name}' (used total)")
            entries.append({**base, "amount": amount, "paymentMode": "cash", "notes": ""})
            continue

        low = ptxt.lower()
        if re.match(r"^\d", ptxt):
            entries.append({**base, "amount": amount, "paymentMode": "phonepe", "notes": str(pp).strip()})
            continue

        has_cash = "cash" in low
        has_pay = bool(re.search(r"pay|transfer|acc|a/c|account|sbi", low))
        if has_cash and has_pay:
            mode = "mixed"
            flags.append(f"row {rownum}: says '{ptxt}' (cash and phonepe, split not given) - '{name}' {amount}")
        elif has_cash:
            mode = "cash"
        else:
            mode = "phonepe"
            if re.search(r"pending|jankari|borrow", low):
                flags.append(f"row {rownum}: says '{ptxt}' - '{name}' {amount}")
        if c is not None and t is not None and c != t:
            flags.append(f"row {rownum}: cash {c} but total {t} - '{name}' (used total)")
        entries.append({**base, "amount": amount, "paymentMode": mode, "notes": str(pp).strip()})

    tot = sum(e["amount"] for e in entries)
    by = {}
    for e in entries:
        by[e["paymentMode"]] = by.get(e["paymentMode"], 0) + e["amount"]
    if sheet_total is not None and abs(sheet_total - tot) > 0.5:
        flags.append(f"sheet total line says {sheet_total}, entries add up to {tot} (diff {tot - sheet_total})")
    fname = f"{year}-{month:02d}-{key.lower()}.json"
    out = {"month": f"{key.title()} {year}", "sheet": ws.title, "count": len(entries),
           "total": tot, "totalByMode": by, "sheetTotalLine": sheet_total,
           "checkThese": flags, "expenses": entries}
    with open(os.path.join(outdir, fname), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=2)
    summary.append((fname, len(entries), tot, by, sheet_total, flags))

for fname, n, tot, by, st, flags in summary:
    print(f"\n{fname}: {n} entries, total {tot}, {by}, sheet line {st}")
    for fl in flags:
        print("  -", fl)
