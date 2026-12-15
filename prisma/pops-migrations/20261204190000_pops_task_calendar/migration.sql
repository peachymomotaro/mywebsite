ALTER TABLE "PopsTask" ADD COLUMN "startDate" DATE, ADD COLUMN "dueDate" DATE;
ALTER TABLE "PopsTask" ADD CONSTRAINT "PopsTask_date_order_check" CHECK ("startDate" IS NULL OR "dueDate" IS NULL OR "startDate" <= "dueDate");
