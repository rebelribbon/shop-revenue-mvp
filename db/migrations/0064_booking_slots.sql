CREATE TABLE app.booking_slot (
 id uuid PRIMARY KEY DEFAULT app.uuid_v7(),business_id uuid NOT NULL REFERENCES app.business(id),
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),created_by_user_id uuid REFERENCES app."user"(id),
 starts_at timestamptz NOT NULL,ends_at timestamptz NOT NULL,active boolean NOT NULL DEFAULT true,
 UNIQUE(business_id,id), UNIQUE(business_id,starts_at),
 CHECK(ends_at>starts_at AND ends_at<=starts_at+interval '8 hours')
);
CREATE TABLE app.booking_reservation (
 id uuid PRIMARY KEY DEFAULT app.uuid_v7(),business_id uuid NOT NULL REFERENCES app.business(id),
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),created_by_user_id uuid REFERENCES app."user"(id),
 slot_id uuid NOT NULL,customer_id uuid NOT NULL,request_id uuid NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','confirmed','declined')),
 appointment_id uuid,
 UNIQUE(business_id,id),UNIQUE(business_id,request_id),
 FOREIGN KEY(business_id,slot_id) REFERENCES app.booking_slot(business_id,id),
 FOREIGN KEY(business_id,customer_id) REFERENCES app.customer(business_id,id),
 FOREIGN KEY(business_id,appointment_id) REFERENCES app.appointment(business_id,id)
);
CREATE UNIQUE INDEX booking_slot_pending_once ON app.booking_reservation(business_id,slot_id) WHERE status='pending';
CREATE INDEX booking_reservation_status_idx ON app.booking_reservation(business_id,status,created_at);
SELECT app.apply_tenant_rls('app.booking_slot');
SELECT app.apply_tenant_rls('app.booking_reservation');
GRANT SELECT,INSERT ON app.booking_slot TO app_user;
GRANT UPDATE(active) ON app.booking_slot TO app_user;
GRANT SELECT,UPDATE(status,appointment_id) ON app.booking_reservation TO app_user;
GRANT SELECT ON app.booking_slot,app.booking_reservation TO worker_user,admin_user;
CREATE POLICY booking_slot_capability ON app.booking_slot FOR SELECT TO migration_owner USING(business_id=app.current_business_id());
CREATE POLICY booking_reservation_capability ON app.booking_reservation FOR ALL TO migration_owner USING(business_id=app.current_business_id()) WITH CHECK(business_id=app.current_business_id());
CREATE POLICY booking_appointment_availability ON app.appointment FOR SELECT TO migration_owner USING(business_id=app.current_business_id());
CREATE POLICY booking_slot_owner ON app.booking_slot AS RESTRICTIVE FOR ALL TO app_user
 USING(app.current_actor_type()='support' OR EXISTS(SELECT 1 FROM app.membership m WHERE m.business_id=booking_slot.business_id AND m.user_id=app.current_actor_id() AND m.role='owner' AND m.status='active'))
 WITH CHECK(app.current_actor_type()='user' AND EXISTS(SELECT 1 FROM app.membership m WHERE m.business_id=booking_slot.business_id AND m.user_id=app.current_actor_id() AND m.role='owner' AND m.status='active'));
CREATE POLICY booking_reservation_owner ON app.booking_reservation AS RESTRICTIVE FOR ALL TO app_user
 USING(app.current_actor_type()='support' OR EXISTS(SELECT 1 FROM app.membership m WHERE m.business_id=booking_reservation.business_id AND m.user_id=app.current_actor_id() AND m.role='owner' AND m.status='active'))
 WITH CHECK(app.current_actor_type()='user' AND EXISTS(SELECT 1 FROM app.membership m WHERE m.business_id=booking_reservation.business_id AND m.user_id=app.current_actor_id() AND m.role='owner' AND m.status='active'));
-- The same lock covers public reservations and staff calendar writes.
CREATE FUNCTION app.lock_booking_calendar() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,app AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('booking-calendar:'||NEW.business_id::text,0));
 RETURN NEW;
END $$;
CREATE TRIGGER booking_calendar_lock BEFORE INSERT OR UPDATE ON app.appointment FOR EACH ROW EXECUTE FUNCTION app.lock_booking_calendar();
CREATE FUNCTION app.read_booking_slots(p_slug text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,app AS $$
DECLARE b app.business; result jsonb;
BEGIN
 SELECT * INTO b FROM app.business WHERE booking_slug=p_slug AND status='active';
 IF NOT FOUND THEN RETURN '[]'::jsonb; END IF;
 PERFORM set_config('app.business_id',b.id::text,true);
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'startsAt',s.starts_at,'endsAt',s.ends_at,'label',to_char(s.starts_at AT TIME ZONE b.timezone,'Dy, Mon FMDD · HH12:MI AM')) ORDER BY s.starts_at),'[]'::jsonb) INTO result
 FROM (SELECT s.* FROM app.booking_slot s WHERE s.business_id=b.id AND s.active
  AND s.starts_at>now()+interval '2 hours' AND s.starts_at<now()+interval '90 days'
  AND NOT EXISTS(SELECT 1 FROM app.appointment a WHERE a.business_id=b.id AND a.status='scheduled'
   AND a.starts_at<s.ends_at AND coalesce(a.ends_at,a.starts_at+interval '1 hour')>s.starts_at)
  AND NOT EXISTS(SELECT 1 FROM app.booking_reservation r JOIN app.booking_slot rs ON rs.business_id=r.business_id AND rs.id=r.slot_id
   WHERE r.business_id=b.id AND r.status='pending' AND rs.starts_at<s.ends_at AND rs.ends_at>s.starts_at)
  ORDER BY s.starts_at LIMIT 200) s;
 RETURN result;
END $$;
CREATE FUNCTION app.reserve_booking_slot(p_slug text,p_slot uuid,p_request uuid,p_first text,p_last text,p_phone text,p_email text,p_what text,p_service text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app AS $$
DECLARE b app.business;s app.booking_slot;c uuid;prior uuid;
BEGIN
 SELECT * INTO b FROM app.business WHERE booking_slug=p_slug AND status='active';
 IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_TRANSITION: booking unavailable'; END IF;
 PERFORM set_config('app.business_id',b.id::text,true);
 PERFORM pg_advisory_xact_lock(hashtextextended('booking-calendar:'||b.id::text,0));
 SELECT id INTO prior FROM app.booking_reservation WHERE business_id=b.id AND request_id=p_request;
 IF FOUND THEN RETURN prior; END IF;
 SELECT * INTO s FROM app.booking_slot WHERE business_id=b.id AND id=p_slot AND active;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(app.read_booking_slots(p_slug)) j WHERE j->>'id'=p_slot::text)
 THEN RAISE EXCEPTION 'INVALID_TRANSITION: that time is no longer available'; END IF;
 c:=app.request_booking(p_slug,p_first,p_last,p_phone,p_email,p_what,p_service,to_char(s.starts_at AT TIME ZONE b.timezone,'Mon FMDD HH12:MI AM'));
 INSERT INTO app.booking_reservation(business_id,slot_id,customer_id,request_id) VALUES(b.id,s.id,c,p_request) RETURNING id INTO prior;
 RETURN prior;
END $$;
REVOKE ALL ON FUNCTION app.read_booking_slots(text),app.reserve_booking_slot(text,uuid,uuid,text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.read_booking_slots(text),app.reserve_booking_slot(text,uuid,uuid,text,text,text,text,text,text) TO app_user;
REVOKE ALL ON FUNCTION app.lock_booking_calendar() FROM PUBLIC;
