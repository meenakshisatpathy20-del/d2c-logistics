-- How the delivery agent collected COD (CASH or UPI), from the courier payout file.
ALTER TABLE "CodRemittance" ADD COLUMN "mode" TEXT;
