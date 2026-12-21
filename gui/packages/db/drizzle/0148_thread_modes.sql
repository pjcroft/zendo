ALTER TABLE `projects` ADD `short_mode_default` integer;--> statement-breakpoint
ALTER TABLE `projects` ADD `lean_mode_default` integer;--> statement-breakpoint
ALTER TABLE `threads` ADD `short_mode` integer;--> statement-breakpoint
ALTER TABLE `threads` ADD `lean_mode` integer;--> statement-breakpoint
CREATE TABLE `thread_mode_instructions` (
	`thread_id` text PRIMARY KEY NOT NULL,
	`hash` text NOT NULL,
	`reset_at` integer NOT NULL,
	`messages` integer NOT NULL,
	`resend` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`thread_id`) REFERENCES `threads`(`id`) ON UPDATE no action ON DELETE cascade
);
