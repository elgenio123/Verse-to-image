UPDATE settings SET value=jsonb_set(value,'{telegram}',
 '{"incomingEnabled":false,"incomingUserId":""}'::jsonb || (value->'telegram'));

CREATE TABLE telegram_receiver (
 id boolean PRIMARY KEY DEFAULT true CHECK(id),
 bot_id text, token_hash text, next_offset bigint NOT NULL DEFAULT 0,
 lease uuid, lease_expires_at timestamptz,
 last_polled_at timestamptz, error text
);
INSERT INTO telegram_receiver(id) VALUES(true);

CREATE TABLE telegram_requests (
 bot_id text NOT NULL, update_id bigint NOT NULL,
 chat_id text NOT NULL, user_id text NOT NULL, message_id bigint NOT NULL,
 kind text NOT NULL CHECK(kind IN ('generate','command')),
 card_id uuid REFERENCES cards(id) ON DELETE SET NULL,
 reply_text text NOT NULL DEFAULT '',
 reply_status text NOT NULL DEFAULT 'pending' CHECK(reply_status IN ('pending','sending','sent','failed')),
 reply_error text, reply_version integer NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(bot_id,update_id)
);
CREATE UNIQUE INDEX telegram_request_card ON telegram_requests(card_id) WHERE kind='generate';
CREATE INDEX telegram_pending_replies ON telegram_requests(created_at) WHERE reply_status='pending';
