ALTER TABLE cards DROP CONSTRAINT cards_kind_check;
ALTER TABLE cards ADD CONSTRAINT cards_kind_check CHECK(kind IN ('daily','manual','preview','test','summary'));
ALTER TABLE cards ADD COLUMN source_text text;
ALTER TABLE cards ADD COLUMN summary_language text CHECK(summary_language IN ('auto','en','fr'));
ALTER TABLE cards ADD COLUMN art_direction text;
UPDATE settings SET value=jsonb_set(value,'{openrouter}',
 '{"summaryModel":"openai/gpt-4.1-mini"}'::jsonb || (value->'openrouter'))
WHERE NOT (value->'openrouter' ? 'summaryModel');
