ALTER TABLE "chat_messages" ALTER COLUMN "body" SET DEFAULT '';--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "review_requested_at" timestamp;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "attachment_name" varchar(255);--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "attachment_path" text;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "attachment_type" varchar(80);--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "metadata" jsonb;--> statement-breakpoint
ALTER TABLE "work_posts" ADD COLUMN "booking_id" uuid;--> statement-breakpoint
ALTER TABLE "work_posts" ADD CONSTRAINT "work_posts_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;