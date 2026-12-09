-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "priceFrom" INTEGER;

-- CreateIndex
CREATE INDEX "Product_priceFrom_idx" ON "Product"("priceFrom");

-- Backfill
UPDATE "Product" pr SET "priceFrom" = (
  SELECT MIN("basePrice") FROM "ProductVariant" v WHERE v."productId" = pr.id AND v."deletedAt" IS NULL AND v."isActive"
);
