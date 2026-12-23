ALTER TABLE "change_sets" ADD COLUMN "occurred_at" timestamp DEFAULT now() NOT NULL;--> statement-breakpoint
UPDATE "change_sets" SET "occurred_at" = "created_at";--> statement-breakpoint
CREATE INDEX "change_sets_repository_id_occurred_at_idx" ON "change_sets" USING btree ("repository_id","occurred_at");