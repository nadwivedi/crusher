const express = require("express");
const auth = require("../middleware/auth");
const { requireSection } = require("../middleware/staffAccess");
const { getNextQuotationNumber, issueQuotationNumber } = require("../controllers/quotationController");

const router = express.Router();

router.use(auth);
// Quotations sit with Sales: staff need Sales switched on for their login
router.use(requireSection("sales"));

router.get("/next-number", getNextQuotationNumber);
router.post("/number", issueQuotationNumber);

module.exports = router;
