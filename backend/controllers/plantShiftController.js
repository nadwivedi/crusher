const mongoose = require("mongoose");
const { applyVisibility } = require("../middleware/staffAccess");
const PlantShift = require("../models/PlantShift");
const { scopedFilter, scopedIdFilter } = require("../utils/ownership");
const { getActor } = require("../utils/requestContext");

class ShiftError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

const SHIFTS = { day: "Day Shift", night: "Night Shift" };
const MAX_SCHEDULED = 12;
const DOWNTIME_FIELDS = [
  ["mechanicalDowntime", "Mechanical downtime"],
  ["electricalDowntime", "Electrical trip losses"],
  ["noFeedHours", "No-feed / idle hours"],
  ["otherDowntime", "Other downtime"],
];
// The values kept in an entry's history before each edit
const TRACKED = ["shiftDate", "shift", "scheduledHours", "operatingHours", ...DOWNTIME_FIELDS.map(([key]) => key), "unaccountedHours", "tph", "production", "notes"];

const round = (value, places = 2) => {
  const factor = 10 ** places;
  return Math.round(Number(value || 0) * factor) / factor;
};

// An hours / TPH value: empty is 0; otherwise a number of 0 or more
const readNumber = (value, label) => {
  if (value === "" || value === null || value === undefined) return 0;
  const number = Number(value);
  if (!Number.isFinite(number)) throw new ShiftError(400, `${label} must be a number`);
  if (number < 0) throw new ShiftError(400, `${label} cannot be negative`);
  return number;
};

// "2026-12-14" (or a full date) to midnight UTC of that day
const readDate = (value) => {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) throw new ShiftError(400, "Enter the date");
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(date.getTime())) throw new ShiftError(400, "Enter a valid date");
  return date;
};

const dayText = (date) => date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });

// Checks the body against the shift rules and returns the fields to save, with unaccounted hours and production worked out
const readBody = (body) => {
  const shiftDate = readDate(body.shiftDate);
  const shift = SHIFTS[body.shift] ? body.shift : "";
  if (!shift) throw new ShiftError(400, "Choose Day Shift or Night Shift");

  const scheduledHours = body.scheduledHours === "" || body.scheduledHours === undefined || body.scheduledHours === null
    ? MAX_SCHEDULED
    : readNumber(body.scheduledHours, "Scheduled hours");
  if (scheduledHours <= 0) throw new ShiftError(400, "Scheduled hours must be more than 0");
  if (scheduledHours > MAX_SCHEDULED) throw new ShiftError(400, `A shift is ${MAX_SCHEDULED} hours: scheduled hours cannot be more`);

  const operatingHours = readNumber(body.operatingHours, "Operating hours");
  if (operatingHours > scheduledHours) throw new ShiftError(400, "Operating hours cannot be more than the scheduled hours");

  const downtime = Object.fromEntries(DOWNTIME_FIELDS.map(([key, label]) => [key, round(readNumber(body[key], label))]));
  const totalDowntime = Object.values(downtime).reduce((sum, hours) => sum + hours, 0);
  const accounted = round(operatingHours + totalDowntime);
  if (accounted > scheduledHours + 0.001) {
    throw new ShiftError(400, `Operating hours + downtime come to ${accounted} hours, more than the ${scheduledHours} scheduled hours`);
  }

  const tph = readNumber(body.tph, "Crusher TPH");
  return {
    shiftDate,
    shift,
    scheduledHours: round(scheduledHours),
    operatingHours: round(operatingHours),
    ...downtime,
    unaccountedHours: round(Math.max(0, scheduledHours - accounted)),
    tph: round(tph),
    production: round(operatingHours * tph, 3),
    notes: String(body.notes || "").trim().slice(0, 500),
  };
};

// The same date and shift entered already (other than the entry being edited)
const ensureNoDuplicate = async (req, fields, exceptId = null) => {
  const query = scopedFilter(req, { shiftDate: fields.shiftDate, shift: fields.shift });
  if (exceptId) query._id = { $ne: exceptId };
  const existing = await PlantShift.findOne(query).select("_id").lean();
  if (existing) {
    throw new ShiftError(409, `${SHIFTS[fields.shift]} of ${dayText(fields.shiftDate)} is already entered. Edit that entry instead.`, { existingId: existing._id });
  }
};

const sendError = (res, error, message) => {
  if (error instanceof ShiftError) return res.status(error.status).json({ message: error.message, ...error.extra });
  // Two saves of the same shift at once: the unique index stops the second
  if (error?.code === 11000) return res.status(409).json({ message: "This date and shift is already entered. Edit that entry instead." });
  return res.status(400).json({ message, error: error.message });
};

/** GET /plant-shifts?from=yyyy-mm-dd&to=yyyy-mm-dd: the shifts, newest first (all of them without dates). */
const getPlantShifts = async (req, res) => {
  try {
    const query = scopedFilter(req);
    if (req.query.from) query.shiftDate = { ...(query.shiftDate || {}), $gte: readDate(req.query.from) };
    if (req.query.to) query.shiftDate = { ...(query.shiftDate || {}), $lte: readDate(req.query.to) };
    // Staff see only their allowed days
    const shifts = await PlantShift.find(applyVisibility(req, query, "shiftDate"))
      .select("-history")
      .sort({ shiftDate: -1, shift: 1 })
      .lean();
    return res.json({ data: shifts });
  } catch (error) {
    if (error instanceof ShiftError) return sendError(res, error);
    return res.status(500).json({ message: "Failed to fetch plant shifts", error: error.message });
  }
};

/** GET /plant-shifts/:id/history: what the entry was before each edit. */
const getPlantShiftHistory = async (req, res) => {
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) return res.status(400).json({ message: "Invalid entry id" });
  try {
    const shift = await PlantShift.findOne(scopedIdFilter(req, id)).select("history").lean();
    if (!shift) return res.status(404).json({ message: "Entry not found" });
    return res.json({ data: [...(shift.history || [])].reverse() });
  } catch (error) {
    return res.status(500).json({ message: "Failed to fetch the history", error: error.message });
  }
};

const createPlantShift = async (req, res) => {
  try {
    const fields = readBody(req.body || {});
    await ensureNoDuplicate(req, fields);
    const shift = await PlantShift.create({ userId: req.userId, ...fields });
    return res.status(201).json({ data: shift });
  } catch (error) {
    return sendError(res, error, "Failed to save the shift");
  }
};

const updatePlantShift = async (req, res) => {
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) return res.status(400).json({ message: "Invalid entry id" });

  try {
    const fields = readBody(req.body || {});
    const shift = await PlantShift.findOne(scopedIdFilter(req, id));
    if (!shift) return res.status(404).json({ message: "Entry not found" });
    await ensureNoDuplicate(req, fields, shift._id);

    // Keep what it was before this edit, when anything changes
    const before = Object.fromEntries(TRACKED.map((key) => [key, shift[key]]));
    const changed = TRACKED.some((key) => String(before[key]) !== String(fields[key]));
    if (changed) {
      const actor = getActor();
      shift.history.push({ at: new Date(), by: actor?.name || (actor?.kind === "staff" ? "Staff" : "Owner"), values: before });
      if (shift.history.length > 20) shift.history.splice(0, shift.history.length - 20);
    }
    Object.assign(shift, fields);
    await shift.save();
    const data = shift.toObject();
    delete data.history;
    return res.json({ data });
  } catch (error) {
    return sendError(res, error, "Failed to update the shift");
  }
};

const deletePlantShift = async (req, res) => {
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) return res.status(400).json({ message: "Invalid entry id" });

  try {
    const shift = await PlantShift.findOneAndDelete(scopedIdFilter(req, id));
    if (!shift) return res.status(404).json({ message: "Entry not found" });
    return res.json({ message: "Shift entry deleted" });
  } catch (error) {
    return res.status(500).json({ message: "Failed to delete the shift", error: error.message });
  }
};

module.exports = {
  getPlantShifts,
  getPlantShiftHistory,
  createPlantShift,
  updatePlantShift,
  deletePlantShift,
};
