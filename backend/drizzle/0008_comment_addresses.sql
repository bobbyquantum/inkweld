-- A comment names its document by an address that has the project's slug in it
-- (`username:slug:document`). Renaming a project left its comments under the old
-- one, where the lists of a document's comments don't find them.
UPDATE `comment_threads`
SET `document_id` = `address`.`prefix` || substr(
  `document_id`,
  instr(`document_id`, ':') + instr(substr(`document_id`, instr(`document_id`, ':') + 1), ':')
)
FROM (
  SELECT `projects`.`id` AS `project`, `users`.`username` || ':' || `projects`.`slug` AS `prefix`
  FROM `projects` JOIN `users` ON `users`.`id` = `projects`.`user_id`
  WHERE `users`.`username` IS NOT NULL
) AS `address`
WHERE `address`.`project` = `comment_threads`.`project_id`
  AND `document_id` LIKE '%:%:%'
  AND substr(`document_id`, 1, length(`address`.`prefix`) + 1) <> `address`.`prefix` || ':';
