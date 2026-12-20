ALTER TABLE "ai_runs" ADD COLUMN "usage_units" double precision;--> statement-breakpoint
CREATE INDEX "ai_runs_started_at_idx" ON "ai_runs" USING btree ("started_at");