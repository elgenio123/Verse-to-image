UPDATE settings SET value=jsonb_set(value,'{appearance}',
 '{"colorMode":"daily"}'::jsonb || (value->'appearance'))
WHERE NOT (value->'appearance' ? 'colorMode');
