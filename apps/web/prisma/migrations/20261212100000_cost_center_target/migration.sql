-- Food cost target per cost center (in % of net revenue)
ALTER TABLE "CostCenter" ADD COLUMN IF NOT EXISTS "targetCostPercent" DECIMAL(5,2);
