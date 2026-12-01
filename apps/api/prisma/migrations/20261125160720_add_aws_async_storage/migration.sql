-- AlterTable
ALTER TABLE "DataJob" ADD COLUMN     "inputObjectKey" VARCHAR(1024),
ADD COLUMN     "outputObjectKey" VARCHAR(1024);

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "emailQueuedAt" TIMESTAMP(3);
