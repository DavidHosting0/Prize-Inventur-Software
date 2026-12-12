-- Offline card payments: the card is taken on a separate device and the
-- cashier records the card brand (Visa, Mastercard ...).
ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'CARD_OFFLINE' AFTER 'CARD';

ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "cardBrand" TEXT;
