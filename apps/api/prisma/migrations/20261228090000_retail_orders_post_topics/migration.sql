-- CreateEnum
CREATE TYPE "PurchaseType" AS ENUM ('RETAIL', 'WHOLESALE');

-- CreateEnum
CREATE TYPE "PostTopic" AS ENUM ('COSMETICS', 'SUPPLEMENTS', 'GINSENG');

-- AlterTable: orders placed before retail existed were all wholesale, new ones default to retail
ALTER TABLE "Order" ADD COLUMN     "purchaseType" "PurchaseType" NOT NULL DEFAULT 'WHOLESALE',
ADD COLUMN     "transferReportedAt" TIMESTAMP(3);
ALTER TABLE "Order" ALTER COLUMN "purchaseType" SET DEFAULT 'RETAIL';

-- AlterTable
ALTER TABLE "Post" ADD COLUMN     "topic" "PostTopic";
