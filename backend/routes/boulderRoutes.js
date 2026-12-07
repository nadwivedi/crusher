const express = require("express");
const {
  createBoulder,
  getAllBoulders,
  getBoulderById,
  editBoulder,
  deleteBoulder,
} = require("../controllers/boulderController");
const { getMonthlyReport, getBoulderStock, setOpeningBoulder, getProductionOverview, setProductionShares } = require("../controllers/boulderStockController");
const auth = require("../middleware/auth");
const { requireSection, ownerOnly, ownEntryOnly } = require("../middleware/staffAccess");
const Boulder = require("../models/Boulder");
const checkPermission = require("../middleware/role");

const router = express.Router();

router.use(auth);
// Staff need this part switched on for their login
router.use(requireSection("boulder"));

router.get("/", getAllBoulders);
// The site's boulder stock (opening + boulder in − material sold) and its opening: the owner only
router.get("/stock", ownerOnly, getBoulderStock);
// Month wise production and material wise sales: the owner only, it has sales in it
router.get("/monthly-report", ownerOnly, getMonthlyReport);
router.put("/opening", ownerOnly, setOpeningBoulder);
// Lifetime estimate of each material's stock from the owner's production split: the owner only
router.get("/production-overview", ownerOnly, getProductionOverview);
router.put("/production-shares", ownerOnly, setProductionShares);
router.get("/:id", getBoulderById);
router.post("/", checkPermission("add"), createBoulder);
router.put("/:id", checkPermission("edit"), ownEntryOnly(Boulder, "boulderDate"), editBoulder);
router.delete("/:id", ownerOnly, deleteBoulder);

module.exports = router;
