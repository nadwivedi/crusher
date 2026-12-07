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

// Tons are summed per calendar month in India, whatever the server's own time zone
const monthOf = (field) => ({ $dateToString: { format: "%Y-%m", date: `$${field}`, timezone: "Asia/Kolkata" } });

// A day (yyyy-mm-dd) at a time of day in India; null when it is not valid
const readDay = (value, time) => {
  const text = String(value || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = new Date(`${text}T${time}+05:30`);
  return Number.isNaN(date.getTime()) ? null : date;
};

/**
 * GET /boulders/monthly-report?from&to (owner): per month, the boulder crushed (boulder entries and dump → hopper, as
 * in the boulder stock) and the sales by material, all in kg. Sales without a weight cannot be counted in tons: how
 * many there are and their cft are sent too.
 */
const getMonthlyReport = async (req, res) => {
  try {
    const from = readDay(req.query.from, "00:00:00.000");
    const to = readDay(req.query.to, "23:59:59.999");
    if (!from || !to || from > to) return res.status(400).json({ message: "Pick the from and to dates" });
    const userId = new mongoose.Types.ObjectId(String(req.userId));
    const range = { $gte: from, $lte: to };
    const monthlyWeight = (Model, dateField, weightField, extra = {}) => Model.aggregate([
      { $match: { userId, [dateField]: range, ...extra } },
      { $group: { _id: monthOf(dateField), weight: { $sum: `$${weightField}` } } },
      { $project: { _id: 0, month: "$_id", weight: 1 } },
    ]);
    const unweighed = { $lte: [{ $ifNull: ["$netWeight", 0] }, 0] };
    const [boulders, fromDump, sales] = await Promise.all([
      monthlyWeight(Boulder, "boulderDate", "netWeight"),
      monthlyWeight(DumpMovement, "movementDate", "weight", { type: "to_hopper" }),
      Sales.aggregate([
        { $match: { userId, saleDate: range } },
        {
          $group: {
            _id: { month: monthOf("saleDate"), material: { $toLower: { $trim: { input: { $ifNull: ["$stoneSize", "other"] } } } } },
            weight: { $sum: "$netWeight" },
            count: { $sum: 1 },
            unweighedCount: { $sum: { $cond: [unweighed, 1, 0] } },
            unweighedCft: { $sum: { $cond: [unweighed, "$cubicMeterQty", 0] } },
          },
        },
        { $project: { _id: 0, month: "$_id.month", material: "$_id.material", weight: 1, count: 1, unweighedCount: 1, unweighedCft: 1 } },
      ]),
    ]);
    return res.json({ boulders, fromDump, sales });
  } catch (error) {
    return res.status(500).json({ message: "Failed to load the monthly report", error: error.message });
  }
};

// The owner's production split: [{ material (lower case), percent }], only the ones above 0
const readShares = (user) => (Array.isArray(user?.productionShares) ? user.productionShares : [])
  .map((item) => ({ material: String(item?.material || "").trim().toLowerCase(), percent: Math.max(0, toNumber(item?.percent)) }))
  .filter((item) => item.material && item.percent > 0);

/**
 * GET /boulders/production-overview (owner): the lifetime estimate of each material's stock.
 * Boulder in = the opening boulder + all boulder crushed since (boulder entries and dump → hopper), as in the
 * boulder stock. Each material's estimated production is boulder in × its % (the owner's split); its sales since
 * the opening, in kg, are taken off. Sales billed by volume without a weight cannot be counted in tons: how many
 * and their cft are sent per material.
 */
const getProductionOverview = async (req, res) => {
  try {
    const user = await User.findById(req.userId).select("openingBoulder productionShares").lean();
    const opening = readOpening(user);
    const since = opening.weight > 0 && opening.date ? new Date(opening.date) : null;
    const userId = new mongoose.Types.ObjectId(String(req.userId));
    const unweighed = { $lte: [{ $ifNull: ["$netWeight", 0] }, 0] };
    const [boulders, fromDump, sales] = await Promise.all([
      sumFrom(Boulder, req.userId, "boulderDate", "netWeight", since),
      sumFrom(DumpMovement, req.userId, "movementDate", "weight", since, { type: "to_hopper" }),
      Sales.aggregate([
        { $match: { userId, ...(since ? { saleDate: { $gte: since } } : {}) } },
        {
          $group: {
            _id: { $toLower: { $trim: { input: { $ifNull: ["$stoneSize", "other"] } } } },
            weight: { $sum: { $ifNull: ["$netWeight", 0] } },
            count: { $sum: 1 },
            unweighedCount: { $sum: { $cond: [unweighed, 1, 0] } },
            unweighedCft: { $sum: { $cond: [unweighed, { $ifNull: ["$cubicMeterQty", 0] }, 0] } },
          },
        },
        { $project: { _id: 0, material: "$_id", weight: 1, count: 1, unweighedCount: 1, unweighedCft: 1 } },
      ]),
    ]);
    return res.json({
      opening,
      since,
      crushedFromBoulder: boulders.weight,
      crushedFromDump: fromDump.weight,
      boulderIn: opening.weight + boulders.weight + fromDump.weight,
      shares: readShares(user),
      sales: sales.map((row) => ({ ...row, material: row.material || "other" })),
    });
  } catch (error) {
    return res.status(500).json({ message: "Failed to load the production overview", error: error.message });
  }
};

/**
 * PUT /boulders/production-shares { shares: [{ material, percent }] } (owner): what 100 ton of boulder gives,
 * material by material. The %s add up to 100 at most; the rest is loss.
 */
const setProductionShares = async (req, res) => {
  try {
    const list = Array.isArray(req.body?.shares) ? req.body.shares : [];
    const byMaterial = new Map();
    list.forEach((item) => {
      const material = String(item?.material || "").replace(/\s+/g, " ").trim().toLowerCase().slice(0, 40);
      const percent = Math.round(toNumber(item?.percent) * 100) / 100;
      if (!material) return;
      if (percent < 0 || percent > 100) throw Object.assign(new Error("A % must be between 0 and 100"), { status: 400 });
      if (percent > 0) byMaterial.set(material, percent);
    });
    const shares = [...byMaterial].map(([material, percent]) => ({ material, percent }));
    const total = shares.reduce((sum, item) => sum + item.percent, 0);
    if (total > 100.001) return res.status(400).json({ message: `The %s add up to ${Math.round(total * 100) / 100}%; keep them to 100% at most` });
    await User.updateOne({ _id: req.userId }, { $set: { productionShares: shares } });
    return res.json({ shares });
  } catch (error) {
    return res.status(error.status || 500).json({ message: error.message || "Failed to save the production split" });
  }
};

module.exports = { getMonthlyReport, getBoulderStock, setOpeningBoulder, getProductionOverview, setProductionShares };
