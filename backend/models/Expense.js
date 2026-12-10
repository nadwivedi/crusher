const mongoose = require("mongoose");

const expenseItemSchema = new mongoose.Schema(
  {
    expenseGroup: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ExpenseType",
      required: true,
      alias: "expenseType",
    },
    expenseGroupName: {
      type: String,
      trim: true,
      default: "",
      alias: "expenseTypeName",
    },
    quantity: {
      type: Number,
      default: null,
    },
    unit: {
      type: String,
      trim: true,
      default: "",
    },
    unitPrice: {
      type: Number,
      default: null,
    },
    total: {
      type: Number,
      default: 0,
    },
  },
  { _id: false }
);

const expenseSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    expenseGroup: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ExpenseType",
      // Not needed when the type is written by hand ("Other")
      required() {
        return !String(this.customType || "").trim();
      },
      default: null,
      alias: "expenseType",
    },
    // Expense type written by hand when "Other" is picked instead of one from the list
    customType: {
      type: String,
      trim: true,
      default: "",
    },
    expenseNumber: {
      type: String,
      trim: true,
      default: "",
    },
    party: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Party",
      default: null,
    },
    amount: {
      type: Number,
      required: true,
      min: 0.01,
    },
    // Amount actually paid now. Missing on older records, which were fully paid.
    paidAmount: {
      type: Number,
      min: 0,
      default: null,
    },
    items: {
      type: [expenseItemSchema],
      default: [],
    },
    // Cash / bank account the money moved through. Empty on older entries, which count under Cash Account.
    account: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Bank",
      default: null,
    },
    method: {
      type: String,
      enum: ["cash", "bank", "upi", "card", "credit", "other"],
      default: "cash",
      trim: true,
      lowercase: true,
    },
    expenseDate: {
      type: Date,
      default: Date.now,
    },
    // Made by Payroll for a salary payment or advance; it is changed and deleted only from Payroll
    payrollEntry: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PayrollEntry",
      default: null,
    },
    notes: {
      type: String,
      trim: true,
      default: "",
    },
  },
  { timestamps: true }
);

// Who added and last changed each entry
expenseSchema.plugin(require("./plugins/audit"));

module.exports = mongoose.models.Expense || mongoose.model("Expense", expenseSchema);
