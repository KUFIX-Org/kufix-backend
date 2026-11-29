CREATE INDEX "bookings_customer_created_idx" ON "bookings" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE INDEX "bookings_provider_created_idx" ON "bookings" USING btree ("provider_id","created_at");--> statement-breakpoint
CREATE INDEX "chat_messages_thread_created_idx" ON "chat_messages" USING btree ("thread_id","created_at");--> statement-breakpoint
CREATE INDEX "chat_threads_customer_updated_idx" ON "chat_threads" USING btree ("customer_id","updated_at");--> statement-breakpoint
CREATE INDEX "chat_threads_provider_updated_idx" ON "chat_threads" USING btree ("provider_id","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "job_offers_job_provider_unique" ON "job_offers" USING btree ("job_id","provider_id");--> statement-breakpoint
CREATE INDEX "job_offers_job_created_idx" ON "job_offers" USING btree ("job_id","created_at");--> statement-breakpoint
CREATE INDEX "job_posts_status_created_idx" ON "job_posts" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "job_posts_customer_created_idx" ON "job_posts" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE INDEX "post_comments_post_created_idx" ON "post_comments" USING btree ("post_type","post_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "post_likes_post_user_unique" ON "post_likes" USING btree ("post_type","post_id","user_id");--> statement-breakpoint
CREATE INDEX "quote_requests_customer_created_idx" ON "quote_requests" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE INDEX "quote_requests_category_status_created_idx" ON "quote_requests" USING btree ("category","status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "quotes_request_provider_unique" ON "quotes" USING btree ("request_id","provider_id");--> statement-breakpoint
CREATE INDEX "quotes_provider_created_idx" ON "quotes" USING btree ("provider_id","created_at");--> statement-breakpoint
CREATE INDEX "reviews_provider_hidden_created_idx" ON "reviews" USING btree ("provider_id","hidden","created_at");--> statement-breakpoint
CREATE INDEX "reviews_visible_created_idx" ON "reviews" USING btree ("hidden","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_lower_unique" ON "users" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX "verification_documents_provider_created_idx" ON "verification_documents" USING btree ("provider_id","created_at");--> statement-breakpoint
CREATE INDEX "verification_documents_status_created_idx" ON "verification_documents" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "wallet_transactions_user_created_idx" ON "wallet_transactions" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "wallet_transactions_type_status_created_idx" ON "wallet_transactions" USING btree ("type","status","created_at");--> statement-breakpoint
CREATE INDEX "work_posts_visible_created_idx" ON "work_posts" USING btree ("visible","created_at");--> statement-breakpoint
CREATE INDEX "work_posts_provider_created_idx" ON "work_posts" USING btree ("provider_id","created_at");