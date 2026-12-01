const express = require("express");
const {
  createSales,
  getAllSales,
  getSalesById,
  getSaleInvoice,
  editSales,
  deleteSales,
  getRateEntries,
  bulkUpdateRate,
} = require("../controllers/salesController");

const auth = require("../middleware/auth");
const { requireSection, ownerOnly, ownEntryOnly } = require("../middleware/staffAccess");
const Sales = require("../models/Sales");
const checkPermission = require("../middleware/role");

const router = express.Router();

// Apply authentication middleware to all sales routes
router.use(auth);
// Staff need this part switched on for their login
router.use(requireSection("sales"));

router.get("/", getAllSales);
// Bulk pricing of a party's sales: the owner only
router.get("/rate-entries", ownerOnly, getRateEntries);
router.post("/bulk-rate", ownerOnly, bulkUpdateRate);
router.get("/:id/invoice", getSaleInvoice);
router.get("/:id", getSalesById);
router.post("/", checkPermission('add'), createSales);
router.put("/:id", checkPermission('edit'), ownEntryOnly(Sales, "saleDate"), editSales);
router.delete("/:id", ownerOnly, deleteSales);

module.exports = router;
