const Counter = require("../models/Counter");

// Quotation numbers run per financial year (April to March): QT-2026-27-0001, QT-2026-27-0002 ...
// Opening the quotation page only peeks at the next number; a number is used up when the
// quotation is printed or sent.

const readDate = (value) => {
  const date = value ? new Date(value) : new Date();
  return Number.isNaN(date.getTime()) ? new Date() : date;
};

// 2026-12-11 -> "2026-27"; 2027-02-01 -> "2026-27"; 2027-04-01 -> "2027-28"
const financialYear = (date) => {
  const start = date.getMonth() >= 3 ? date.getFullYear() : date.getFullYear() - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
};

const formatNumber = (fy, seq) => `QT-${fy}-${String(seq).padStart(4, "0")}`;

const counterKey = (fy) => `quotations:${fy}`;

const getNextQuotationNumber = async (req, res) => {
  try {
    const fy = financialYear(readDate(req.query.date));
    const counter = await Counter.findOne({ userId: req.userId, key: counterKey(fy) }).lean();
    return res.json({ number: formatNumber(fy, (counter?.seq || 0) + 1), financialYear: fy });
  } catch (error) {
    return res.status(500).json({ message: "Could not read the quotation number", error: error.message });
  }
};

const issueQuotationNumber = async (req, res) => {
  try {
    const fy = financialYear(readDate(req.body?.date));
    const counter = await Counter.findOneAndUpdate(
      { userId: req.userId, key: counterKey(fy) },
      { $inc: { seq: 1 } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );
    return res.json({ number: formatNumber(fy, counter.seq), financialYear: fy });
  } catch (error) {
    return res.status(500).json({ message: "Could not give a quotation number", error: error.message });
  }
};

module.exports = { getNextQuotationNumber, issueQuotationNumber, financialYear };
