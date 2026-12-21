CREATE TABLE IF NOT EXISTS `deleted_thread_ledger` (
	`thread_id` text PRIMARY KEY NOT NULL,
	`deleted_at` integer NOT NULL
);
