CREATE TABLE IF NOT EXISTS settings (id boolean PRIMARY KEY DEFAULT true CHECK(id), value jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS secrets (name text PRIMARY KEY, encrypted text NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token_hash text PRIMARY KEY, expires_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS login_attempts (address text PRIMARY KEY, attempts integer NOT NULL DEFAULT 0, reset_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS overrides (local_date date PRIMARY KEY, passage jsonb NOT NULL, confirmed_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS cards (
 id uuid PRIMARY KEY, request_key uuid UNIQUE,
 kind text NOT NULL CHECK(kind IN ('daily','manual','preview','test')),
 text text NOT NULL, reference text NOT NULL, translation text NOT NULL, theme text,
 local_date date, status text NOT NULL DEFAULT 'queued', error text,
 appearance jsonb NOT NULL, generation_config jsonb NOT NULL,
 background_source text, image_bytes integer CHECK(image_bytes<=100000),
 visibility text NOT NULL DEFAULT 'private', published boolean NOT NULL DEFAULT false,
 delivery_status text NOT NULL DEFAULT 'none', delivery_error text, telegram_message_id text,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS daily_cards (local_date date PRIMARY KEY, card_id uuid NOT NULL REFERENCES cards(id));
CREATE TABLE IF NOT EXISTS scheduler (id boolean PRIMARY KEY DEFAULT true CHECK(id), cursor_date date NOT NULL, last_tick timestamptz, error text);
CREATE TABLE IF NOT EXISTS worker (id boolean PRIMARY KEY DEFAULT true CHECK(id), card_id uuid REFERENCES cards(id), lease text, expires_at timestamptz);
INSERT INTO worker(id) VALUES (true) ON CONFLICT DO NOTHING;
CREATE INDEX IF NOT EXISTS cards_queue ON cards(created_at) WHERE status IN ('queued','composing') OR delivery_status='queued';
CREATE INDEX IF NOT EXISTS cards_gallery ON cards(created_at DESC);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
