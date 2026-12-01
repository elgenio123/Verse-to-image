UPDATE settings
SET value = value #- '{telegram,incomingEnabled}'
WHERE (value->'telegram') ? 'incomingEnabled';
