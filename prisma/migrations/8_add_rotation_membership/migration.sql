-- CreateTable
CREATE TABLE "RotationMembership" (
    "id" TEXT NOT NULL,
    "rotationId" TEXT NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "indexOffset" INTEGER NOT NULL DEFAULT 0,
    "entries" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RotationMembership_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RotationMembership_rotationId_effectiveFrom_key" ON "RotationMembership"("rotationId", "effectiveFrom");

-- AddForeignKey
ALTER TABLE "RotationMembership" ADD CONSTRAINT "RotationMembership_rotationId_fkey" FOREIGN KEY ("rotationId") REFERENCES "Rotation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: one version per scheduled rotation, effective from its anchor,
-- holding today's active members in order. Weeks already rewritten by earlier
-- membership edits can't be recovered.
INSERT INTO "RotationMembership" ("id", "rotationId", "effectiveFrom", "indexOffset", "entries")
SELECT
    'backfill_' || r."id",
    r."id",
    r."anchorDate",
    0,
    COALESCE(
        (
            SELECT jsonb_agg(jsonb_build_object('engineerId', e."id", 'name', e."name") ORDER BY m."position")
            FROM "RotationMember" m
            JOIN "Engineer" e ON e."id" = m."engineerId"
            WHERE m."rotationId" = r."id" AND e."active"
        ),
        '[]'::jsonb
    )
FROM "Rotation" r
WHERE r."kind" = 'scheduled';
