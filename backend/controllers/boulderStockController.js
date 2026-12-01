const mongoose = require("mongoose");
const Boulder = require("../models/Boulder");
const DumpMovement = require("../models/DumpMovement");
const Sales = require("../models/Sales");
const User = require("../models/User");

const toNumber = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

// The account's opening boulder: { date, weight (kg), notes }; weight 0 when none is set
const readOpening = (user) => {
  const opening = user?.openingBoulder || {};
  return { date: opening.date || null, weight: Math.max(0, toNumber(opening.weight)), notes: opening.notes || "" };
};

// Sum of one field of a model's entries from a date on (all of them without a date)
const sumFrom = async (Model, userId, dateField, weightField, since, extra = {}) => {
  const match = { userId: new mongoose.Types.ObjectId(String(userId)), ...extra };
  if (since) match[dateField] = { $gte: since };
  const [row] = await Model.aggregate([
    { $match: match },
    { $group: { _id: null, weight: { $sum: `$${weightField}` }, count: { $sum: 1 } } },
  ]);
  return { weight: toNumber(row?.weight), count: toNumber(row?.count) };
};

/**
 * GET /boulders/stock (owner): the site's boulder as on today.
 * Opening boulder (counted on its date) + boulder crushed since (everything fed to the hopper: boulder entries and
 * dump → hopper) = total; − material sold since (the net weight of the sales) = boulder left. Sales billed by volume
 * without a weight cannot be counted in tons; how many there are is sent too.
 */
const getBoulderStock = async (req, res) => {
  try {
    const user = await User.findById(req.userId).select("openingBoulder").lean();
    const opening = readOpening(user);
    const since = opening.weight > 0 && opening.date ? new Date(opening.date) : null;
    const [boulders, fromDump, sold, unweighed] = await Promise.all([
      sumFrom(Boulder, req.userId, "boulderDate", "netWeight", since),
      sumFrom(DumpMovement, req.userId, "movementDate", "weight", since, { type: "to_hopper" }),
      sumFrom(Sales, req.userId, "saleDate", "netWeight", since),
      sumFrom(Sales, req.userId, "saleDate", "netWeight", since, { pricingMode: "per_cubic_meter", netWeight: { $lte: 0 } }),
    ]);
    const crushed = boulders.weight + fromDump.weight;
    const total = opening.weight + crushed;
    return res.json({
      opening,
      crushed,
      crushedFromBoulder: boulders.weight,
      crushedFromDump: fromDump.weight,
      total,
      sold: sold.weight,
      salesCount: sold.count,
      unweighedSales: unweighed.count,
      balance: total - sold.weight,
    });
  } catch (error) {
    return res.status(500).json({ message: "Failed to load boulder stock", error: error.message });
  }
};

/**
 * PUT /boulders/opening { date, weight (kg), notes } (owner): the boulder at the site when the account started
 * using the software. weight 0 removes it.
 */
const setOpeningBoulder = async (req, res) => {
  try {
    const weight = Math.round(Math.max(0, toNumber(req.body?.weight)) * 1000) / 1000;
    const date = req.body?.date ? new Date(`${String(req.body.date).slice(0, 10)}T00:00:00.000`) : null;
    if (weight > 0 && (!date || Number.isNaN(date.getTime()))) return res.status(400).json({ message: "Pick the date of the opening boulder" });
    if (weight > 100000000) return res.status(400).json({ message: "Enter the opening boulder in tons" });
    const openingBoulder = weight > 0
      ? { date, weight, notes: String(req.body?.notes || "").trim().slice(0, 200) }
      : { date: null, weight: 0, notes: "" };
    await User.updateOne({ _id: req.userId }, { $set: { openingBoulder } });
    return res.json({ opening: openingBoulder });
  } catch (error) {
    return res.status(500).json({ message: error.message || "Failed to save the opening boulder" });
  }
};

module.exports = { getBoulderStock, setOpeningBoulder };
