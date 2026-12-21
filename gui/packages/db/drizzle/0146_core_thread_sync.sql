CREATE TABLE IF NOT EXISTS `core_project_map` (
	`core_project_id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `core_thread_pending` (
	`thread_id` text NOT NULL,
	`field` text NOT NULL,
	`session_id` text,
	`request_id` text NOT NULL,
	`value_json` text NOT NULL,
	`changed_at` integer NOT NULL,
	PRIMARY KEY(`thread_id`, `field`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `core_thread_sync` (
	`thread_id` text PRIMARY KEY NOT NULL,
	`core_thread_id` text NOT NULL,
	`session_id` text,
	`seen_json` text DEFAULT '{}' NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `core_thread_sync_core_id_idx` ON `core_thread_sync` (`core_thread_id`);
