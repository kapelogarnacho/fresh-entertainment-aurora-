-- Artist bookings, contracts, and payments for every part of the app.

CREATE TABLE booking_requests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id  text UNIQUE,
  client_id    uuid NOT NULL REFERENCES clients ON DELETE RESTRICT,
  artist_id    uuid NOT NULL REFERENCES artists ON DELETE RESTRICT,
  event_id     uuid REFERENCES events ON DELETE SET NULL,
  starts_at    timestamptz NOT NULL,
  ends_at      timestamptz NOT NULL,
  location     text,
  offered_fee  numeric(12,2) CHECK (offered_fee >= 0),
  currency     text NOT NULL DEFAULT 'KES' CHECK (currency ~ '^[A-Z]{3}$'),
  status       text NOT NULL DEFAULT 'requested'
               CHECK (status IN ('requested','accepted','declined','cancelled','completed')),
  notes        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);
CREATE INDEX bookings_artist ON booking_requests (artist_id, starts_at);
CREATE INDEX bookings_client ON booking_requests (client_id);
CREATE INDEX bookings_event ON booking_requests (event_id);

CREATE TABLE contracts (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id        text UNIQUE,
  booking_request_id uuid NOT NULL UNIQUE REFERENCES booking_requests ON DELETE RESTRICT,
  agreed_fee         numeric(12,2) NOT NULL CHECK (agreed_fee >= 0),
  currency           text NOT NULL DEFAULT 'KES' CHECK (currency ~ '^[A-Z]{3}$'),
  document_url       text,
  status             text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','signed','cancelled')),
  signed_at          timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'signed' OR signed_at IS NOT NULL)
);

-- Each payment is for exactly one order, subscription or contract.
-- Never store card numbers, CVVs or M-Pesa PINs.
CREATE TABLE payments (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id        text UNIQUE,
  order_id           uuid REFERENCES orders ON DELETE RESTRICT,
  subscription_id    uuid REFERENCES subscriptions ON DELETE RESTRICT,
  contract_id        uuid REFERENCES contracts ON DELETE RESTRICT,
  amount             numeric(12,2) NOT NULL CHECK (amount > 0),
  currency           text NOT NULL DEFAULT 'KES' CHECK (currency ~ '^[A-Z]{3}$'),
  method             text NOT NULL CHECK (method IN ('mpesa','card','bank','cash','other')),
  provider_reference text,  -- e.g. M-Pesa receipt number
  status             text NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending','succeeded','failed','refunded')),
  paid_at            timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (method, provider_reference),
  CHECK (num_nonnulls(order_id, subscription_id, contract_id) = 1)
);
CREATE INDEX payments_order ON payments (order_id);
CREATE INDEX payments_subscription ON payments (subscription_id);
CREATE INDEX payments_contract ON payments (contract_id);

CREATE TRIGGER bookings_updated  BEFORE UPDATE ON booking_requests FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER contracts_updated BEFORE UPDATE ON contracts        FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER payments_updated  BEFORE UPDATE ON payments         FOR EACH ROW EXECUTE FUNCTION set_updated_at();
