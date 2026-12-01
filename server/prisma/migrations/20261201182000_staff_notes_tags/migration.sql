CREATE TABLE customer_note (
  id SERIAL PRIMARY KEY, "customerId" INTEGER NOT NULL REFERENCES customer(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "authorId" INTEGER NOT NULL REFERENCES staff_user(id) ON UPDATE CASCADE, text VARCHAR(1000) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX "customer_note_customerId_createdAt_idx" ON customer_note("customerId","createdAt");
CREATE TABLE customer_tag (id SERIAL PRIMARY KEY, name VARCHAR(60) NOT NULL UNIQUE);
CREATE TABLE customer_tag_link (
  "customerId" INTEGER NOT NULL REFERENCES customer(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "tagId" INTEGER NOT NULL REFERENCES customer_tag(id) ON DELETE CASCADE ON UPDATE CASCADE,
  PRIMARY KEY ("customerId","tagId"));
CREATE INDEX "customer_tag_link_tagId_idx" ON customer_tag_link("tagId");
INSERT INTO customer_tag(name) VALUES ('VIP'),('Corporate'),('Family'),('Needs assistance');
