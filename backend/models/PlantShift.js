const mongoose = require("mongoose");

// How the crusher plant ran in one shift: hours run, downtime by cause, crusher TPH and the production that gives.
// Each date has at most one Day Shift (06:00 AM - 06:00 PM) and one Night Shift (06:00 PM - 06:00 AM, the next morning).
// unaccountedHours and production are worked out by the server: scheduled - run - downtime, and run x TPH.
const plantShiftSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    // The day the shift starts (a night shift belongs to the date it starts on), midnight UTC
    shiftDate: {
      type: Date,
      required: true,
    },
    shift: {
      type: String,
      enum: ["day", "night"],
      required: true,
    },
    scheduledHours: { type: Number, default: 12, min: 0, max: 12 },
    operatingHours: { type: Number, default: 0, min: 0 },
    mechanicalDowntime: { type: Number, default: 0, min: 0 },
    electricalDowntime: { type: Number, default: 0, min: 0 },
    noFeedHours: { type: Number, default: 0, min: 0 },
    otherDowntime: { type: Number, default: 0, min: 0 },
    // Hours of the shift no one accounted for: scheduled - operating - all downtime
    unaccountedHours: { type: Number, default: 0, min: 0 },
    tph: { type: Number, default: 0, min: 0 },
    // Tons crushed: operating hours x TPH
    production: { type: Number, default: 0, min: 0 },
    notes: { type: String, trim: true, default: "" },
    // The entry as it was before each edit, newest last (the last 20 kept)
    history: {
      type: [
        new mongoose.Schema(
          {
            at: { type: Date, default: Date.now },
            by: { type: String, default: "" },
            values: { type: mongoose.Schema.Types.Mixed },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

// One entry per date and shift
plantShiftSchema.index({ userId: 1, shiftDate: 1, shift: 1 }, { unique: true });

// Who added and last changed each entry
plantShiftSchema.plugin(require("./plugins/audit"));

module.exports = mongoose.models.PlantShift || mongoose.model("PlantShift", plantShiftSchema);
