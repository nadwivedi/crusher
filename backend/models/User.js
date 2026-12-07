const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
    },
    mobile: {
      type: String,
      required: true,
      trim: true,
      unique: true,
    },
    password: {
      type: String,
      required: true,
      trim: true,
      select: false,
    },
    state: {
      type: String,
      trim: true,
      default: "",
    },
    district: {
      type: String,
      trim: true,
      default: "",
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
    // Language the app shows for this login: "en" (default), "hi", or "both" (English with Hindi under it);
    // kept here so it follows them to any device
    language: {
      type: String,
      enum: ["en", "hi", "both"],
      default: "en",
    },
    // How a new sale starts for this account and its staff: by weight (ton) or by volume (cubic feet)
    defaultPricingMode: {
      type: String,
      enum: ["per_ton", "per_cubic_meter"],
      default: "per_ton",
    },
    // Record both cubic feet and weight on a sale, whichever it is billed by: the weight counts in tons sold
    // We quarry / manage our own boulder: a new boulder entry starts with supplier N/A
    ownBoulderDefault: {
      type: Boolean,
      default: false,
    },
    recordBothQuantities: {
      type: Boolean,
      default: false,
    },
    // GST % a sale marked as GST sale starts with (5% is the usual rate on crushed stone)
    gstRate: {
      type: Number,
      default: 5,
      min: 0,
      max: 100,
    },
    // Printed at the top of every sale invoice, under the crusher name
    businessAddress: {
      type: String,
      trim: true,
      default: "",
    },
    gstin: {
      type: String,
      trim: true,
      uppercase: true,
      default: "",
    },
    // Royalty per ton a sale marked as royalty sale starts with (Rs, e.g. 80 per ton)
    royaltyRate: {
      type: Number,
      default: 0,
      min: 0,
    },
    // When the starter expense types (Electricity, Food, ...) were added; unset means not yet
    defaultExpenseTypesAddedAt: {
      type: Date,
    },
    // Last time the account (owner or any of its staff) used the app; kept to within a few minutes
    lastActivityAt: {
      type: Date,
      default: null,
    },
    // Turned off by the admin: the owner and their staff can sign in but only see the deactivated notice
    isActive: {
      type: Boolean,
      default: true,
    },
    deactivatedAt: {
      type: Date,
      default: null,
    },
    // Subscription: yearly (price per year) or lifetime (one-time price). Set by the admin.
    planType: {
      type: String,
      enum: ["yearly", "lifetime"],
      default: "yearly",
    },
    planPrice: {
      type: Number,
      default: 0,
      min: 0,
    },
    // When the plan started and when it ends (start of that day in India time). A lifetime plan has no end.
    planStartAt: {
      type: Date,
      default: null,
    },
    planEndAt: {
      type: Date,
      default: null,
    },
    featureAccess: {
      saleReturn: {
        type: Boolean,
        default: false,
      },
      stockAdjustment: {
        type: Boolean,
        default: false,
      },
      // Enterprise: weighbridge integration. Only the admin turns it on.
      weighbridge: {
        type: Boolean,
        default: false,
      },
    },
    // Materials the crusher sells beyond the usual sizes (60mm, 40mm, ... dust), each with its own rates
    customMaterials: {
      type: [
        {
          _id: false,
          name: { type: String, trim: true, maxlength: 40, required: true },
          rate: { type: Number, default: 0, min: 0 },
          ratePerCubicMeter: { type: Number, default: 0, min: 0 },
        },
      ],
      default: [],
    },
    // The owner's estimate of what 100 ton of boulder gives: the % of each material (e.g. 20mm 30%). The rest of
    // 100% is loss. Used by the Production vs Sales report to estimate the stock of each material.
    productionShares: {
      type: [
        {
          _id: false,
          material: { type: String, trim: true, lowercase: true, maxlength: 40, required: true },
          percent: { type: Number, default: 0, min: 0, max: 100 },
        },
      ],
      default: [],
    },
    // Boulder already lying on the dump when the account started using the app: the date it was counted
    // and its weight in kg. The dump stock starts from it.
    openingBoulderStock: {
      date: { type: Date, default: null },
      weight: { type: Number, default: 0, min: 0 },
      notes: { type: String, trim: true, maxlength: 200, default: "" },
    },
    // All the boulder at the site (dump and crusher) when the account started using the app: the date it was counted
    // and its weight in kg. Boulder left = this + boulder crushed since − material sold since.
    openingBoulder: {
      date: { type: Date, default: null },
      weight: { type: Number, default: 0, min: 0 },
      notes: { type: String, trim: true, maxlength: 200, default: "" },
    },
    materialRates: {
      tenMmRate: {
        type: Number,
        default: 0,
        min: 0,
      },
      tenMmRatePerCubicMeter: {
        type: Number,
        default: 0,
        min: 0,
      },
      twentyMmRate: {
        type: Number,
        default: 0,
        min: 0,
      },
      twentyMmRatePerCubicMeter: {
        type: Number,
        default: 0,
        min: 0,
      },
      fortyMmRate: {
        type: Number,
        default: 0,
        min: 0,
      },
      fortyMmRatePerCubicMeter: {
        type: Number,
        default: 0,
        min: 0,
      },
      sixtyMmRate: {
        type: Number,
        default: 0,
        min: 0,
      },
      sixtyMmRatePerCubicMeter: {
        type: Number,
        default: 0,
        min: 0,
      },
      sixMmRate: {
        type: Number,
        default: 0,
        min: 0,
      },
      sixMmRatePerCubicMeter: {
        type: Number,
        default: 0,
        min: 0,
      },
      fourMmRate: {
        type: Number,
        default: 0,
        min: 0,
      },
      fourMmRatePerCubicMeter: {
        type: Number,
        default: 0,
        min: 0,
      },
      wmmRate: {
        type: Number,
        default: 0,
        min: 0,
      },
      wmmRatePerCubicMeter: {
        type: Number,
        default: 0,
        min: 0,
      },
      gsbRate: {
        type: Number,
        default: 0,
        min: 0,
      },
      gsbRatePerCubicMeter: {
        type: Number,
        default: 0,
        min: 0,
      },
      dustRate: {
        type: Number,
        default: 0,
        min: 0,
      },
      dustRatePerCubicMeter: {
        type: Number,
        default: 0,
        min: 0,
      },
    },
  },
  {
    timestamps: true,
  }
);

userSchema.index({ email: 1 }, { unique: true, sparse: true });

module.exports = mongoose.models.User || mongoose.model("User", userSchema);
