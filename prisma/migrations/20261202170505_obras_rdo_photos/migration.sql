-- AddForeignKey
ALTER TABLE "obra_files" ADD CONSTRAINT "obra_files_rdoId_fkey" FOREIGN KEY ("rdoId") REFERENCES "rdos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
