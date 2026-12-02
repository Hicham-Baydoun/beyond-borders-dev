-- ENH-11 (KAN-116): the language of a customer's pages and emails ('en' or 'ar'). Every existing customer starts in
-- English.
ALTER TABLE "customer" ADD COLUMN "language" VARCHAR(2) NOT NULL DEFAULT 'en';
