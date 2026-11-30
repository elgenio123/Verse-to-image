-- Existing choices and all saved images/credentials remain intact.
UPDATE settings SET value=jsonb_set(value,'{appearance}',
 '{"decoration":"auto","accentColor":"#d9bd83"}'::jsonb || (value->'appearance'))
WHERE NOT (value->'appearance' ? 'decoration') OR NOT (value->'appearance' ? 'accentColor');
