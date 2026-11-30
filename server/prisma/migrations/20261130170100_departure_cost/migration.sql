-- BRN-03 (KAN-97): what each traveler costs the agency on a departure. Staff only.
ALTER TABLE "departure" ADD COLUMN "costPerPerson" DECIMAL(10,2);
