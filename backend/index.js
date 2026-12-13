const express = require("express");
const cookieParser = require("cookie-parser");
const cors = require("cors");
const dotenv = require("dotenv");
const path = require("path");
const connectDB = require("./config/mongodb");
const syncOwnershipIndexes = require("./config/syncIndexes");
const { backfillDieselStock, backfillUsedInVehicle } = require("./utils/diesel");
const { backfillDefaultExpenseTypes } = require("./utils/expenseTypes");
const authRoutes = require("./routes/authRoutes");
const adminAuthRoutes = require("./routes/adminAuthRoutes");
const adminUserRoutes = require("./routes/adminUserRoutes");
const adminAuditRoutes = require("./routes/adminAuditRoutes");
const adminDeployRoutes = require("./routes/adminDeployRoutes");
const bankRoutes = require("./routes/bankRoutes");
const boulderRoutes = require("./routes/boulderRoutes");
const dumpStockRoutes = require("./routes/dumpStockRoutes");
const employeeRoutes = require("./routes/employeeRoutes");
const expenseTypeRoutes = require("./routes/expenseTypeRoutes");
const expenseRoutes = require("./routes/expenseRoutes");
const materialUsedRoutes = require("./routes/materialUsedRoutes");
const meterReadingRoutes = require("./routes/meterReadingRoutes");
const plantShiftRoutes = require("./routes/plantShiftRoutes");
const paymentRoutes = require("./routes/paymentRoutes");
const payrollRoutes = require("./routes/payrollRoutes");
const partyRoutes = require("./routes/partyRoutes");
const purchaseRoutes = require("./routes/purchaseRoutes");
const purchaseReturnRoutes = require("./routes/purchaseReturnRoutes");
const receiptRoutes = require("./routes/receiptRoutes");
const reportRoutes = require("./routes/reportRoutes");
const salesRoutes = require("./routes/salesRoutes");
const quotationRoutes = require("./routes/quotationRoutes");
const saleReturnRoutes = require("./routes/saleReturnRoutes");
const stockAdjustmentRoutes = require("./routes/stockAdjustmentRoutes");
const stockRoutes = require("./routes/stockRoutes");
const transportRoutes = require("./routes/transportRoutes");
const monthlyHireRoutes = require("./routes/monthlyHireRoutes");
const uploadRoutes = require("./routes/uploadRoutes");
const vehicleRoutes = require("./routes/vehicleRoutes");
const vehicleDocumentRoutes = require("./routes/vehicleDocumentRoutes");
const ocrRoutes = require("./routes/ocrRoutes");
const weighbridgeRoutes = require("./routes/weighbridgeRoutes");

dotenv.config({ path: path.join(__dirname, ".env") });
// Count days in India time even when the server clock is UTC
require("./config/timezone");

const app = express();
const PORT = process.env.PORT || 5000;

const corsOptions = {
  origin: ["http://localhost:5173", "http://localhost:5174", "http://localhost:5175", "https://app.crusherbook.com", "https://crusherbook.com", "https://adm.crusherbook.com"],
  credentials: true,
};

app.use(cors(corsOptions));
app.use(cookieParser());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use("/uploads", express.static(path.join(__dirname, "uploads")));

app.get("/", (req, res) => {
  res.json({ message: "Backend is running" });
});

app.use("/api/users", authRoutes);
app.use("/api/admin/auth", adminAuthRoutes);
app.use("/api/admin/users", adminUserRoutes);
app.use("/api/admin/audit", adminAuditRoutes);
app.use("/api/admin/deploy", adminDeployRoutes);
app.use("/api/banks", bankRoutes);
app.use("/api/boulders", boulderRoutes);
app.use("/api/dump-stock", dumpStockRoutes);
app.use("/api/employees", employeeRoutes);
app.use("/api/expense-types", expenseTypeRoutes);
app.use("/api/expense-groups", expenseTypeRoutes);
app.use("/api/expenses", expenseRoutes);
app.use("/api/material-used", materialUsedRoutes);
app.use("/api/meter-readings", meterReadingRoutes);
app.use("/api/plant-shifts", plantShiftRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/payroll", payrollRoutes);
app.use("/api/parties", partyRoutes);
app.use("/api/purchases", purchaseRoutes);
app.use("/api/purchase-returns", purchaseReturnRoutes);
app.use("/api/receipts", receiptRoutes);
app.use("/api/reports", reportRoutes);
app.use("/api/products", stockRoutes);
app.use("/api/stock-adjustments", stockAdjustmentRoutes);
app.use("/api/sales", salesRoutes);
app.use("/api/quotations", quotationRoutes);
app.use("/api/sale-returns", saleReturnRoutes);
app.use("/api/transport", transportRoutes);
app.use("/api/monthly-hires", monthlyHireRoutes);
app.use("/api/uploads", uploadRoutes);
app.use("/api/vehicles", vehicleRoutes);
app.use("/api/vehicle-documents", vehicleDocumentRoutes);
app.use("/api/ocr", ocrRoutes);
app.use("/api/weighbridge", weighbridgeRoutes);

const startServer = async () => {
  try {
    await connectDB();
    await syncOwnershipIndexes();
    // Accounts made before signup created a Diesel item get one now
    await backfillDieselStock().catch((error) => console.error("Diesel backfill failed:", error.message));
    await backfillUsedInVehicle().catch((error) => console.error("Used-in-vehicle backfill failed:", error.message));
    // Accounts made before starter expense types existed get them once
    await backfillDefaultExpenseTypes().catch((error) => console.error("Expense type backfill failed:", error.message));
    app.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
    });
  } catch (error) {
    console.error("Failed to start server:", error.message);
    process.exit(1);
  }
};

startServer();
