UPDATE settings SET value=jsonb_set(value,'{appearance}',
 '{"panelSize":"compact"}'::jsonb || (value->'appearance'))
WHERE NOT (value->'appearance' ? 'panelSize');
