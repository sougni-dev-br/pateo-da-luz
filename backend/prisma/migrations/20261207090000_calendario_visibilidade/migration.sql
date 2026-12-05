-- CreateEnum
CREATE TYPE "CalendarVisibility" AS ENUM ('PUBLICA', 'GRUPO', 'PRIVADA');

-- AlterTable
ALTER TABLE "CalendarNote" ADD COLUMN     "visibility" "CalendarVisibility" NOT NULL DEFAULT 'PUBLICA';

-- CreateTable
CREATE TABLE "CalendarGroup" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CalendarGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CalendarGroupMember" (
    "groupId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "CalendarGroupMember_pkey" PRIMARY KEY ("groupId","userId")
);

-- CreateTable
CREATE TABLE "CalendarNoteGroup" (
    "noteId" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,

    CONSTRAINT "CalendarNoteGroup_pkey" PRIMARY KEY ("noteId","groupId")
);

-- CreateTable
CREATE TABLE "CalendarNoteUser" (
    "noteId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "CalendarNoteUser_pkey" PRIMARY KEY ("noteId","userId")
);

-- CreateIndex
CREATE UNIQUE INDEX "CalendarGroup_nameKey_key" ON "CalendarGroup"("nameKey");

-- CreateIndex
CREATE INDEX "CalendarGroupMember_userId_idx" ON "CalendarGroupMember"("userId");

-- CreateIndex
CREATE INDEX "CalendarNoteGroup_groupId_idx" ON "CalendarNoteGroup"("groupId");

-- CreateIndex
CREATE INDEX "CalendarNoteUser_userId_idx" ON "CalendarNoteUser"("userId");

-- CreateIndex
CREATE INDEX "CalendarNote_createdById_visibility_idx" ON "CalendarNote"("createdById", "visibility");

-- AddForeignKey
ALTER TABLE "CalendarGroupMember" ADD CONSTRAINT "CalendarGroupMember_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "CalendarGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarNoteGroup" ADD CONSTRAINT "CalendarNoteGroup_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "CalendarNote"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarNoteGroup" ADD CONSTRAINT "CalendarNoteGroup_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "CalendarGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarNoteUser" ADD CONSTRAINT "CalendarNoteUser_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "CalendarNote"("id") ON DELETE CASCADE ON UPDATE CASCADE;

