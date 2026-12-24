-- Accounts, artists, clients and venues.
-- external_id = the ID a row had in your old system. The importer uses it to link rows.

CREATE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

CREATE TABLE accounts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id      text UNIQUE,
  auth_provider_id text UNIQUE,  -- user ID from your login provider; never store plain passwords
  email            text NOT NULL CHECK (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  full_name        text NOT NULL,
  phone            text,
  country_code     text NOT NULL DEFAULT 'KE' CHECK (country_code ~ '^[A-Z]{2}$'),
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','closed')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX accounts_email_unique ON accounts (lower(email));

CREATE TABLE account_roles (
  account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  role       text NOT NULL CHECK (role IN ('customer','artist','client','organizer','admin')),
  PRIMARY KEY (account_id, role)
);

CREATE TABLE artists (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id  text UNIQUE,
  account_id   uuid UNIQUE REFERENCES accounts ON DELETE SET NULL,
  stage_name   text NOT NULL,
  bio          text,
  genre        text,
  image_url    text,
  booking_fee  numeric(12,2) CHECK (booking_fee >= 0),
  currency     text NOT NULL DEFAULT 'KES' CHECK (currency ~ '^[A-Z]{3}$'),
  is_bookable  boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE clients (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id   text UNIQUE,
  account_id    uuid UNIQUE REFERENCES accounts ON DELETE SET NULL,
  name          text NOT NULL,
  contact_email text,
  contact_phone text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE venues (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id  text UNIQUE,
  name         text NOT NULL,
  address      text,
  city         text NOT NULL,
  country_code text NOT NULL DEFAULT 'KE' CHECK (country_code ~ '^[A-Z]{2}$'),
  capacity     integer CHECK (capacity > 0),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER accounts_updated BEFORE UPDATE ON accounts FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER artists_updated  BEFORE UPDATE ON artists  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER clients_updated  BEFORE UPDATE ON clients  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER venues_updated   BEFORE UPDATE ON venues   FOR EACH ROW EXECUTE FUNCTION set_updated_at();
