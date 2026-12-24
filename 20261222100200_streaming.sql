-- Music and video, playlists, plans, subscriptions and play history.
-- Store media files elsewhere; media_url holds the link.

CREATE TABLE content_items (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id      text UNIQUE,
  artist_id        uuid REFERENCES artists ON DELETE RESTRICT,
  content_type     text NOT NULL CHECK (content_type IN ('music','video')),
  title            text NOT NULL,
  description      text,
  media_url        text,
  thumbnail_url    text,
  duration_seconds integer CHECK (duration_seconds > 0),
  is_premium       boolean NOT NULL DEFAULT false,
  status           text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
  released_on      date,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'published' OR media_url IS NOT NULL)
);
CREATE INDEX content_browse ON content_items (status, content_type, released_on DESC);
CREATE INDEX content_artist ON content_items (artist_id);

CREATE TABLE playlists (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  account_id  uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  name        text NOT NULL,
  is_public   boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX playlists_account ON playlists (account_id);

CREATE TABLE playlist_items (
  playlist_id     uuid NOT NULL REFERENCES playlists ON DELETE CASCADE,
  content_item_id uuid NOT NULL REFERENCES content_items ON DELETE CASCADE,
  position        integer NOT NULL CHECK (position > 0),
  PRIMARY KEY (playlist_id, content_item_id)
);
CREATE INDEX playlist_items_content ON playlist_items (content_item_id);

CREATE TABLE plans (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id      text UNIQUE,
  name             text NOT NULL UNIQUE,
  price            numeric(12,2) NOT NULL CHECK (price >= 0),
  currency         text NOT NULL DEFAULT 'KES' CHECK (currency ~ '^[A-Z]{3}$'),
  billing_interval text NOT NULL CHECK (billing_interval IN ('day','week','month','year')),
  is_active        boolean NOT NULL DEFAULT true
);

CREATE TABLE subscriptions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id        text UNIQUE,
  account_id         uuid NOT NULL REFERENCES accounts ON DELETE RESTRICT,
  plan_id            uuid NOT NULL REFERENCES plans ON DELETE RESTRICT,
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active','past_due','cancelled','expired')),
  started_at         timestamptz NOT NULL DEFAULT now(),
  current_period_end timestamptz NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (current_period_end > started_at)
);
CREATE UNIQUE INDEX one_live_subscription ON subscriptions (account_id) WHERE status IN ('active','past_due');
CREATE INDEX subscriptions_account ON subscriptions (account_id);
CREATE INDEX subscriptions_plan ON subscriptions (plan_id);

CREATE TABLE play_history (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id     text UNIQUE,
  account_id      uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  content_item_id uuid NOT NULL REFERENCES content_items ON DELETE CASCADE,
  played_at       timestamptz NOT NULL DEFAULT now(),
  seconds_played  integer NOT NULL DEFAULT 0 CHECK (seconds_played >= 0)
);
CREATE INDEX play_history_account ON play_history (account_id, played_at DESC);
CREATE INDEX play_history_content ON play_history (content_item_id, played_at DESC);

CREATE TRIGGER content_updated       BEFORE UPDATE ON content_items FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER playlists_updated     BEFORE UPDATE ON playlists     FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER subscriptions_updated BEFORE UPDATE ON subscriptions FOR EACH ROW EXECUTE FUNCTION set_updated_at();
