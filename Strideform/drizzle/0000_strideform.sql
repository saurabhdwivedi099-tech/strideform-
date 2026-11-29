CREATE TABLE `sf_fields` (
  `key` text PRIMARY KEY NOT NULL,
  `label` text COLLATE NOCASE NOT NULL,
  `unit` text NOT NULL,
  CONSTRAINT `sf_fields_label_unique` UNIQUE (`label`)
);
--> statement-breakpoint
CREATE TABLE `sf_rows` (
  `id` text COLLATE NOCASE PRIMARY KEY NOT NULL,
  `payload` text NOT NULL
);
