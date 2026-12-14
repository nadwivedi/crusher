const express = require("express");
const {
  getPlantShifts,
  getPlantShiftHistory,
  createPlantShift,
  updatePlantShift,
  deletePlantShift,
} = require("../controllers/plantShiftController");
const auth = require("../middleware/auth");
const { requireSection, ownerOnly, ownEntryOnly } = require("../middleware/staffAccess");
const PlantShift = require("../models/PlantShift");
const checkPermission = require("../middleware/role");

const router = express.Router();

router.use(auth);
// Staff need this part switched on for their login
router.use(requireSection("plantOps"));

router.get("/", getPlantShifts);
router.get("/:id/history", getPlantShiftHistory);
router.post("/", checkPermission("add"), createPlantShift);
router.put("/:id", checkPermission("edit"), ownEntryOnly(PlantShift, "shiftDate"), updatePlantShift);
router.delete("/:id", ownerOnly, deletePlantShift);

module.exports = router;
