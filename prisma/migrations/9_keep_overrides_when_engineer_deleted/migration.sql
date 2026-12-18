-- DropForeignKey
ALTER TABLE "Override" DROP CONSTRAINT "Override_replacementEngineerId_fkey";

-- DropForeignKey
ALTER TABLE "Override" DROP CONSTRAINT "Override_originalEngineerId_fkey";

-- AlterTable
ALTER TABLE "Override" ADD COLUMN "replacementEngineerName" TEXT;
ALTER TABLE "Override" ADD COLUMN "originalEngineerName" TEXT;

-- Backfill the name snapshots from the engineers that exist today.
UPDATE "Override" o
SET "replacementEngineerName" = e."name"
FROM "Engineer" e
WHERE e."id" = o."replacementEngineerId";

UPDATE "Override" o
SET "originalEngineerName" = e."name"
FROM "Engineer" e
WHERE e."id" = o."originalEngineerId";

ALTER TABLE "Override" ALTER COLUMN "replacementEngineerName" SET NOT NULL;
