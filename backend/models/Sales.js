const mongoose = require("mongoose");
const { TRANSPORT_BASES } = require("../utils/transportBasis");

const salesSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    partyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Party",
      required: true,
    },
    vehicleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Vehicle",
      default: null,
    },
    vehicleNo: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
    },
    // Driver of the vehicle for this trip, typed on the sale
    driverName: {
      type: String,
      trim: true,
      default: "",
    },
    invoiceNumber: {
      type: String,
      sparse: true,
      trim: true,
      uppercase: true,
    },
    // Weighbridge RST (receipt) number, optional
    rstNo: {
      type: String,
      trim: true,
      uppercase: true,
      default: "",
    },
    saleDate: {
      type: Date,
      default: Date.now,
    },
    entryTime: {
      type: String,
      trim: true,
      default: "",
    },
    exitTime: {
      type: String,
      trim: true,
      default: "",
    },
    stoneSize: {
      type: String,
      required: true,
      // The usual sizes (60mm, 40mm, 20mm, 10mm, 6mm, 4mm, dust, wmm, gsb) or a material the owner added in Masters -> Material Types
      maxlength: 40,
      lowercase: true,
      trim: true,
    },

    grossWeight: {
      type: Number,
      default: 0,
      min: 0,
    },

    tareWeight: {
      type: Number,
      default: 0,
      min: 0,
    },

    netWeight: {
      type: Number,
      default: 0,
      min: 0,
    },
    pricingMode: {
      type: String,
      enum: ["per_ton", "per_cubic_meter"],
      default: "per_ton",
      trim: true,
    },
    cubicMeterQty: {
      type: Number,
      default: 0,
      min: 0,
    },
    rate: {
      type: Number,
      default: 0,
      min: 0,
    },
    totalAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    // GST sale: gstAmount is gstRate % of material + royalty (transport carries no GST) and is already included in totalAmount
    isGst: {
      type: Boolean,
      default: false,
    },
    gstRate: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },
    gstAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    // Royalty sale: royaltyAmount is royaltyQty tons x royaltyRate per ton. It is already included in
    // totalAmount, and a GST sale charges GST on material + royalty.
    isRoyalty: {
      type: Boolean,
      default: false,
    },
    // Royalty pass / slip number
    royaltyNo: {
      type: String,
      trim: true,
      uppercase: true,
      default: "",
    },
    royaltyRate: {
      type: Number,
      default: 0,
      min: 0,
    },
    royaltyQty: {
      type: Number,
      default: 0,
      min: 0,
    },
    royaltyAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    // Whose vehicle carried the material: the party's own, mine, or one hired from a transporter
    transportMode: {
      type: String,
      enum: ["party", "own", "hired"],
      default: "party",
    },
    // Charged to the party for transport. Already included in totalAmount.
    transportCharge: {
      type: Number,
      default: 0,
      min: 0,
    },
    // Hired vehicle: who it was hired from and what I owe them for this trip
    transporterId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Party",
      default: null,
    },
    transportBasis: {
      type: String,
      enum: TRANSPORT_BASES,
      default: "per_ton",
    },
    // Where the material is sent
    dispatchLocation: {
      type: String,
      trim: true,
      default: "",
    },
    // Per-trip hire: where the trip went
    transportLocation: {
      type: String,
      trim: true,
      default: "",
    },
    transportQty: {
      type: Number,
      default: 0,
      min: 0,
    },
    transportRate: {
      type: Number,
      default: 0,
      min: 0,
    },
    transportCost: {
      type: Number,
      default: 0,
      min: 0,
    },
    paidAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    // Cash / bank account the money moved through. Empty on older entries, which count under Cash Account.
    account: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Bank",
      default: null,
    },
    type: {
      type: String,
      enum: ["cash", "credit", "partial"],
      default: "credit",
      trim: true,
    },
    // Set when the weights came from a weighbridge ticket; those weights cannot be changed by hand
    weighmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Weighment",
      default: null,
    },
    weightSource: {
      type: String,
      enum: ["manual", "weighbridge"],
      default: "manual",
    },
    // Anything to remember about the sale; printed on the party statement when asked for
    notes: {
      type: String,
      trim: true,
      maxlength: 300,
      default: "",
    },
    slipImg: {
      type: String,
      trim: true,
      default: "",
    },
    // Set only on sales brought in from old Excel / PDF sales reports: where the entry came from.
    // Never set or changed from the app.
    importSource: {
      type: new mongoose.Schema(
        {
          file: { type: String, trim: true, default: "" },
          sheet: { type: String, trim: true, default: "" },
          row: { type: Number, default: 0 },
          // The payment column as written in the report, e.g. "cash deewan", "borrow", "1500 banki"
          paymentNote: { type: String, trim: true, default: "" },
        },
        { _id: false }
      ),
      default: undefined,
    },
  },
  {
    timestamps: true,
  }
);

salesSchema.index({ userId: 1, invoiceNumber: 1 }, { unique: true, sparse: true });
salesSchema.index({ userId: 1, saleDate: -1, createdAt: -1 });

// Who added and last changed each entry
salesSchema.plugin(require("./plugins/audit"));

module.exports = mongoose.models.Sales || mongoose.model("Sales", salesSchema);
