-- CreateEnum
CREATE TYPE "GoodsReceiptStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'CHANGES_REQUESTED', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "GoodsReceipt" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "status" "GoodsReceiptStatus" NOT NULL DEFAULT 'DRAFT',
    "supplierId" TEXT,
    "referenceNo" TEXT,
    "arrivalDate" DATE NOT NULL,
    "note" TEXT,
    "totalQty" INTEGER NOT NULL DEFAULT 0,
    "totalCost" BIGINT NOT NULL DEFAULT 0,
    "createdById" TEXT NOT NULL,
    "reviewedById" TEXT,
    "submittedAt" TIMESTAMP(3),
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "GoodsReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GoodsReceiptItem" (
    "id" TEXT NOT NULL,
    "receiptId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "variantName" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "lotNumber" TEXT NOT NULL,
    "manufactureDate" DATE,
    "expiryDate" DATE,
    "qty" INTEGER NOT NULL,
    "unitCost" INTEGER NOT NULL,
    "lineTotal" BIGINT NOT NULL,
    "note" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "GoodsReceiptItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GoodsReceiptMessage" (
    "id" TEXT NOT NULL,
    "receiptId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "status" "GoodsReceiptStatus",
    "body" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GoodsReceiptMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GoodsReceipt_code_key" ON "GoodsReceipt"("code");

-- CreateIndex
CREATE INDEX "GoodsReceipt_status_createdAt_idx" ON "GoodsReceipt"("status", "createdAt");

-- CreateIndex
CREATE INDEX "GoodsReceipt_createdById_createdAt_idx" ON "GoodsReceipt"("createdById", "createdAt");

-- CreateIndex
CREATE INDEX "GoodsReceiptItem_receiptId_idx" ON "GoodsReceiptItem"("receiptId");

-- CreateIndex
CREATE INDEX "GoodsReceiptItem_variantId_lotNumber_idx" ON "GoodsReceiptItem"("variantId", "lotNumber");

-- CreateIndex
CREATE INDEX "GoodsReceiptMessage_receiptId_createdAt_idx" ON "GoodsReceiptMessage"("receiptId", "createdAt");

-- AddForeignKey
ALTER TABLE "GoodsReceipt" ADD CONSTRAINT "GoodsReceipt_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoodsReceipt" ADD CONSTRAINT "GoodsReceipt_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "StaffUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoodsReceipt" ADD CONSTRAINT "GoodsReceipt_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "StaffUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoodsReceiptItem" ADD CONSTRAINT "GoodsReceiptItem_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "GoodsReceipt"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoodsReceiptItem" ADD CONSTRAINT "GoodsReceiptItem_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoodsReceiptMessage" ADD CONSTRAINT "GoodsReceiptMessage_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "GoodsReceipt"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoodsReceiptMessage" ADD CONSTRAINT "GoodsReceiptMessage_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "StaffUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Business guards (mirrors the API checks)
ALTER TABLE "GoodsReceiptItem" ADD CONSTRAINT "GoodsReceiptItem_qty_positive" CHECK ("qty" > 0);
ALTER TABLE "GoodsReceiptItem" ADD CONSTRAINT "GoodsReceiptItem_unitCost_nonnegative" CHECK ("unitCost" >= 0);

-- Keep the Supabase Data API locked out of the new tables.
ALTER TABLE "GoodsReceipt" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GoodsReceiptItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GoodsReceiptMessage" ENABLE ROW LEVEL SECURITY;

-- Existing databases: the owner reviews receipts, and the importer role becomes available (the seed also creates it).
UPDATE "Role" SET "permissions" = array(SELECT DISTINCT unnest("permissions" || ARRAY['receipt.read', 'receipt.write', 'receipt.approve'])) WHERE "code" = 'OWNER';
INSERT INTO "Role" ("id", "code", "name", "permissions", "isSystem", "updatedAt")
VALUES (gen_random_uuid()::text, 'IMPORTER', 'Nhập hàng', ARRAY['receipt.read', 'receipt.write'], true, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
