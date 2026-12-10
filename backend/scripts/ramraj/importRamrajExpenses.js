/*
 * Imports the Ramraj Industries expenses (scripts/ramraj/expenses/*.json, made by parse_ramraj_expenses.py
 * from "RAMRAJ 2026-27 EXPENSES.xlsx") for one account.
 *
 *   node scripts/ramraj/importRamrajExpenses.js                    -> dry run: shows what would be added
 *   node scripts/ramraj/importRamrajExpenses.js --commit           -> adds the expenses
 *   options: --user=<userId>  --dir=<folder with the json files>  --month=2026-05 (one month only)
 *            --phonepe-account="<account name>"   (default "PhonePe", created as a bank account if missing)
 *
 * - Each Excel row is one expense. Its Expense Type is the expense name from the Excel, saved as a
 *   hand-written type ("Other"), so no expense groups are created.
 * - Amount is the row's Total Amount. Notes hold exactly what is written in the phonepay column.
 * - Cash rows go to the account's default (Cash) account, PhonePe rows to the PhonePe account.
 *   Rows that say both cash and phonepe ("mixed") go to the Cash account; their notes show it.
 * - All are saved fully paid, with no party (cash expense).
 * - An expense already there with the same date, amount, type and notes is skipped, so running the
 *   script again does not add anything twice (identical Excel rows are matched one for one).
 */
const path = require("path");
const fs = require("fs");
const dotenv = require("dotenv");
const mongoose = require("mongoose");

dotenv.config({ path: path.join(__dirname, "..", "..", ".env"), quiet: true });

const connectDB = require("../../config/mongodb");
const User = require("../../models/User");
const Bank = require("../../models/Bank");
const Expense = require("../../models/Expense");
require("../../models/ExpenseType"); // for populate
const Counter = require("../../models/Counter");
const { ensureDefaultAccount } = require("../../utils/accounts");

const DEFAULT_USER_ID = "6ad75429c56d7ce60756d998";

const arg = (name) => {
  const hit = process.argv.slice(2).find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (!hit) return undefined;
  return hit.includes("=") ? hit.slice(hit.indexOf("=") + 1) : true;
};

const userId = String(arg("user") || DEFAULT_USER_ID);
const dir = path.resolve(String(arg("dir") || path.join(__dirname, "expenses")));
const onlyMonth = arg("month") ? String(arg("month")) : "";
const phonepeAccountName = String(arg("phonepe-account") || "PhonePe").trim();
const commit = Boolean(arg("commit"));

const money = (n) => `Rs ${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Same as the Expenses page: a "YYYY-MM-DD" date is saved as midnight UTC
const toDate = (ymd) => new Date(ymd);
const dupKey = (date, amount, type, notes) => [new Date(date).toISOString().slice(0, 10), Number(amount), String(type || "").trim().toLowerCase(), String(notes || "").trim().toLowerCase()].join("|");

const loadRows = () => {
  if (!fs.existsSync(dir)) throw new Error(`Folder not found: ${dir}`);
  const files = fs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}-.*\.json$/.test(f)).sort();
  const picked = onlyMonth ? files.filter((f) => f.startsWith(onlyMonth)) : files;
  if (picked.length === 0) throw new Error(`No month files${onlyMonth ? ` for ${onlyMonth}` : ""} in ${dir}`);

  const rows = [];
  for (const file of picked) {
    const data = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
    for (const e of data.expenses || []) {
      rows.push({ ...e, file });
    }
  }
  return { files: picked, rows };
};

const main = async () => {
  if (!mongoose.Types.ObjectId.isValid(userId)) throw new Error(`Not a valid user id: ${userId}`);
  const { files, rows } = loadRows();

  // Check every row before touching the database
  const problems = [];
  rows.forEach((r) => {
    const where = `${r.file} row ${r.sheetRow}`;
    if (!r.date || Number.isNaN(toDate(r.date).getTime())) problems.push(`${where}: no valid date`);
    if (!(Number(r.amount) > 0)) problems.push(`${where}: amount ${r.amount} is not more than 0`);
    if (!String(r.expenseName || "").trim()) problems.push(`${where}: no expense name`);
    if (!["cash", "phonepe", "mixed"].includes(r.paymentMode)) problems.push(`${where}: unknown payment mode ${r.paymentMode}`);
  });
  if (problems.length) {
    console.log("Fix these in the JSON first:");
    problems.forEach((p) => console.log(`  - ${p}`));
    process.exitCode = 1;
    return;
  }

  await connectDB();
  const user = await User.findById(userId).select("_id name email businessName").lean();
  if (!user) throw new Error(`User ${userId} not found in this database`);
  console.log(`User: ${user.businessName || user.name || ""} (${userId})`);
  console.log(commit ? "MODE: COMMIT - expenses will be saved\n" : "MODE: DRY RUN - nothing is saved (add --commit to save)\n");

  const cashAccount = commit
    ? await ensureDefaultAccount(userId)
    : await Bank.findOne({ userId, isDefault: true }).lean();
  let phonepeAccount = await Bank.findOne({ userId, name: { $regex: `^${escapeRegex(phonepeAccountName)}$`, $options: "i" } });
  const willCreatePhonepe = !phonepeAccount && rows.some((r) => r.paymentMode === "phonepe");
  if (willCreatePhonepe && commit) {
    phonepeAccount = await Bank.create({ userId, name: phonepeAccountName, type: "bank", totalBalance: 0, notes: "Made by the Ramraj expense import", isDefault: false });
  }
  console.log(`Cash rows    -> ${cashAccount ? cashAccount.name : "Cash Account (will be made)"}`);
  console.log(`PhonePe rows -> ${phonepeAccount ? phonepeAccount.name : `${phonepeAccountName} (new bank account, will be made)`}\n`);

  // Skip rows the account already has
  const dates = rows.map((r) => toDate(r.date));
  const existing = await Expense.find({
    userId,
    expenseDate: { $gte: new Date(Math.min(...dates)), $lte: new Date(Math.max(...dates)) },
  }).select("expenseDate amount customType expenseGroup notes").populate("expenseGroup", "name").lean();
  const inDb = new Map();
  existing.forEach((e) => {
    const key = dupKey(e.expenseDate, e.amount, e.customType || e.expenseGroup?.name, e.notes);
    inDb.set(key, (inDb.get(key) || 0) + 1);
  });

  // Two identical Excel rows (same day, name, amount, notes) are two payments, so match by count:
  // a row is skipped only while the account still has an unmatched expense just like it
  const toAdd = [];
  let skipped = 0;
  for (const r of rows) {
    const key = dupKey(r.date, r.amount, r.expenseName, r.notes);
    const left = inDb.get(key) || 0;
    if (left > 0) {
      inDb.set(key, left - 1);
      skipped += 1;
    } else {
      toAdd.push(r);
    }
  }

  // Per month summary
  const byMonth = new Map();
  for (const r of toAdd) {
    const m = byMonth.get(r.file) || { count: 0, total: 0, cash: 0, phonepe: 0, mixed: 0 };
    m.count += 1;
    m.total += Number(r.amount);
    m[r.paymentMode] += Number(r.amount);
    byMonth.set(r.file, m);
  }
  for (const file of files) {
    const m = byMonth.get(file) || { count: 0, total: 0, cash: 0, phonepe: 0, mixed: 0 };
    console.log(`${file.padEnd(26)} ${String(m.count).padStart(4)} expenses  ${money(m.total).padStart(16)}   cash ${money(m.cash)}, phonepe ${money(m.phonepe)}${m.mixed ? `, mixed ${money(m.mixed)}` : ""}`);
  }
  const grand = toAdd.reduce((s, r) => s + Number(r.amount), 0);
  console.log(`\nTo add: ${toAdd.length} expenses, ${money(grand)}. Already there (skipped): ${skipped}.`);
  console.log("Sample:");
  toAdd.slice(0, 3).forEach((r) => console.log(`  ${r.date}  ${r.expenseName}  ${money(r.amount)}  ${r.paymentMode}${r.notes ? `  notes: ${r.notes}` : ""}`));

  if (!commit || toAdd.length === 0) {
    if (!commit) console.log("\nDry run only. Run again with --commit to save.");
    return;
  }

  // Expense numbers: same counter as the Expenses page (EXP-<year>-NN), taken in one go per year
  const byYear = new Map();
  toAdd.forEach((r) => {
    const y = toDate(r.date).getFullYear();
    byYear.set(y, (byYear.get(y) || 0) + 1);
  });
  const nextNumber = new Map();
  for (const [year, count] of byYear) {
    const counter = await Counter.findOneAndUpdate(
      { key: `expenses:${year}` },
      { $inc: { seq: count } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );
    nextNumber.set(year, counter.seq - count + 1);
  }

  const sorted = [...toAdd].sort((a, b) => a.date.localeCompare(b.date) || a.file.localeCompare(b.file) || a.sheetRow - b.sheetRow);
  const docs = sorted.map((r) => {
    const date = toDate(r.date);
    const year = date.getFullYear();
    const seq = nextNumber.get(year);
    nextNumber.set(year, seq + 1);
    const isPhonepe = r.paymentMode === "phonepe";
    return {
      userId,
      expenseGroup: null,
      customType: String(r.expenseName).trim(),
      expenseNumber: `EXP-${year}-${String(seq).padStart(2, "0")}`,
      party: null,
      amount: Number(r.amount),
      paidAmount: Number(r.amount),
      items: [],
      account: isPhonepe ? phonepeAccount._id : cashAccount._id,
      method: isPhonepe ? "upi" : "cash",
      expenseDate: date,
      notes: String(r.notes || "").trim(),
      createdBy: { kind: "owner", id: userId, name: "Excel import" },
    };
  });

  let saved = 0;
  for (let i = 0; i < docs.length; i += 500) {
    const chunk = docs.slice(i, i + 500);
    await Expense.insertMany(chunk, { ordered: true });
    saved += chunk.length;
    console.log(`Saved ${saved}/${docs.length}`);
  }
  console.log(`\nDone: ${saved} expenses added, ${money(grand)}.`);
};

main()
  .catch((err) => {
    console.error(`\nERROR: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect().catch(() => {}));
