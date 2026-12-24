-- Events, ticket types, orders and issued tickets.

CREATE TABLE events (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id          text UNIQUE,
  venue_id             uuid REFERENCES venues ON DELETE RESTRICT,
  organizer_account_id uuid REFERENCES accounts ON DELETE SET NULL,
  title                text NOT NULL,
  description          text,
  image_url            text,
  starts_at            timestamptz NOT NULL,
  ends_at              timestamptz,
  status               text NOT NULL DEFAULT 'draft'
                       CHECK (status IN ('draft','published','cancelled','completed')),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);
CREATE INDEX events_status_starts ON events (status, starts_at);
CREATE INDEX events_venue ON events (venue_id);
CREATE INDEX events_organizer ON events (organizer_account_id);

CREATE TABLE event_artists (
  event_id          uuid NOT NULL REFERENCES events ON DELETE CASCADE,
  artist_id         uuid NOT NULL REFERENCES artists ON DELETE RESTRICT,
  performance_order integer,
  PRIMARY KEY (event_id, artist_id)
);
CREATE INDEX event_artists_artist ON event_artists (artist_id);

CREATE TABLE ticket_types (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  event_id    uuid NOT NULL REFERENCES events ON DELETE RESTRICT,
  name        text NOT NULL,
  price       numeric(12,2) NOT NULL CHECK (price >= 0),
  currency    text NOT NULL DEFAULT 'KES' CHECK (currency ~ '^[A-Z]{3}$'),
  quantity    integer NOT NULL CHECK (quantity >= 0),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, name)
);

CREATE TABLE orders (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id  text UNIQUE,
  account_id   uuid NOT NULL REFERENCES accounts ON DELETE RESTRICT,
  status       text NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending','paid','cancelled','refunded')),
  total_amount numeric(12,2) NOT NULL CHECK (total_amount >= 0),
  currency     text NOT NULL DEFAULT 'KES' CHECK (currency ~ '^[A-Z]{3}$'),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX orders_account ON orders (account_id, created_at DESC);

CREATE TABLE order_items (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id    text UNIQUE,
  order_id       uuid NOT NULL REFERENCES orders ON DELETE CASCADE,
  ticket_type_id uuid NOT NULL REFERENCES ticket_types ON DELETE RESTRICT,
  quantity       integer NOT NULL CHECK (quantity > 0),
  unit_price     numeric(12,2) NOT NULL CHECK (unit_price >= 0),  -- price at time of purchase
  UNIQUE (order_id, ticket_type_id)
);
CREATE INDEX order_items_ticket_type ON order_items (ticket_type_id);

CREATE TABLE tickets (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id   text UNIQUE,
  order_item_id uuid NOT NULL REFERENCES order_items ON DELETE RESTRICT,
  code          text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', ''),  -- QR code value
  holder_name   text,
  status        text NOT NULL DEFAULT 'valid' CHECK (status IN ('valid','used','void')),
  checked_in_at timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tickets_order_item ON tickets (order_item_id);

-- Prevent overselling. Pending and paid orders both hold stock, so the app
-- should cancel pending orders that are never paid.
CREATE FUNCTION check_ticket_stock(p_ticket_type uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  available integer;
  sold      bigint;
BEGIN
  SELECT quantity INTO available FROM ticket_types WHERE id = p_ticket_type FOR UPDATE;
  SELECT coalesce(sum(i.quantity), 0) INTO sold
    FROM order_items i JOIN orders o ON o.id = i.order_id
   WHERE i.ticket_type_id = p_ticket_type AND o.status IN ('pending','paid');
  IF sold > available THEN
    RAISE EXCEPTION 'Not enough tickets: % requested in total, % available', sold, available
      USING ERRCODE = 'check_violation';
  END IF;
END $$;

CREATE FUNCTION order_items_stock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM check_ticket_stock(NEW.ticket_type_id);
  RETURN NULL;
END $$;
CREATE TRIGGER order_items_stock AFTER INSERT OR UPDATE ON order_items
  FOR EACH ROW EXECUTE FUNCTION order_items_stock();

CREATE FUNCTION orders_stock() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE tt uuid;
BEGIN
  FOR tt IN SELECT ticket_type_id FROM order_items WHERE order_id = NEW.id ORDER BY 1 LOOP
    PERFORM check_ticket_stock(tt);
  END LOOP;
  RETURN NULL;
END $$;
CREATE TRIGGER orders_stock AFTER UPDATE OF status ON orders FOR EACH ROW
  WHEN (OLD.status IN ('cancelled','refunded') AND NEW.status IN ('pending','paid'))
  EXECUTE FUNCTION orders_stock();

CREATE FUNCTION ticket_types_stock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM check_ticket_stock(NEW.id);
  RETURN NULL;
END $$;
CREATE TRIGGER ticket_types_stock AFTER UPDATE OF quantity ON ticket_types FOR EACH ROW
  WHEN (NEW.quantity < OLD.quantity) EXECUTE FUNCTION ticket_types_stock();

CREATE TRIGGER events_updated       BEFORE UPDATE ON events       FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER ticket_types_updated BEFORE UPDATE ON ticket_types FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER orders_updated       BEFORE UPDATE ON orders       FOR EACH ROW EXECUTE FUNCTION set_updated_at();
