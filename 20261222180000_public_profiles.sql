-- Public profiles, follows, shared posts, likes, comments, blocks and reports.

CREATE TABLE public_profiles (
  account_id         uuid PRIMARY KEY REFERENCES accounts ON DELETE CASCADE,
  username           text NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9_]{3,20}$'),
  display_name       text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 50),
  bio                text NOT NULL DEFAULT '' CHECK (char_length(bio) <= 300),
  avatar_key         text,
  adult_confirmed_at timestamptz NOT NULL,  -- when they confirmed they are 18 or older
  suspended_at       timestamptz,           -- set by a moderator; hides the profile and its posts
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER public_profiles_updated BEFORE UPDATE ON public_profiles FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE follows (
  follower_id uuid NOT NULL REFERENCES public_profiles ON DELETE CASCADE,
  followed_id uuid NOT NULL REFERENCES public_profiles ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (follower_id, followed_id),
  CHECK (follower_id <> followed_id)
);
CREATE INDEX follows_followed ON follows (followed_id);

CREATE TABLE blocks (
  blocker_id uuid NOT NULL REFERENCES public_profiles ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES public_profiles ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);
CREATE INDEX blocks_blocked ON blocks (blocked_id);

CREATE TABLE social_posts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq        bigint GENERATED ALWAYS AS IDENTITY UNIQUE,  -- newest-first paging
  author_id  uuid NOT NULL REFERENCES public_profiles ON DELETE CASCADE,
  body       text NOT NULL DEFAULT '' CHECK (char_length(body) <= 2000),
  image_key  text,
  visibility text NOT NULL DEFAULT 'public' CHECK (visibility IN ('public','members')),
  removed_at timestamptz,  -- set by a moderator
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX social_posts_author ON social_posts (author_id, seq DESC);

CREATE TABLE social_likes (
  post_id    uuid NOT NULL REFERENCES social_posts ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES public_profiles ON DELETE CASCADE,
  PRIMARY KEY (post_id, profile_id)
);
CREATE INDEX social_likes_profile ON social_likes (profile_id);

CREATE TABLE social_comments (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id    uuid NOT NULL REFERENCES social_posts ON DELETE CASCADE,
  author_id  uuid NOT NULL REFERENCES public_profiles ON DELETE CASCADE,
  body       text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX social_comments_post ON social_comments (post_id, created_at);
CREATE INDEX social_comments_author ON social_comments (author_id, created_at);

-- The reported text is copied so a report still makes sense after a deletion.
CREATE TABLE social_reports (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id   uuid REFERENCES public_profiles ON DELETE SET NULL,
  target_type   text NOT NULL CHECK (target_type IN ('post','comment','profile')),
  target_id     uuid NOT NULL,
  target_author uuid REFERENCES public_profiles ON DELETE SET NULL,
  target_text   text NOT NULL,
  reason        text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 500),
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open','removed','suspended','dismissed')),
  handled_by    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  handled_at    timestamptz,
  UNIQUE (reporter_id, target_type, target_id)
);
CREATE INDEX social_reports_open ON social_reports (created_at) WHERE status = 'open';
