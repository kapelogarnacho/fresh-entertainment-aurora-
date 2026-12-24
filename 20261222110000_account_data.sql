-- Each person's private Fresh data, moved out of their browser.
-- One row per area of the app, e.g. key 'fe_notes' or 'fe_pix'.
CREATE TABLE account_data (
  account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  key        text NOT NULL,
  value      jsonb NOT NULL,
  version    integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, key)
);
