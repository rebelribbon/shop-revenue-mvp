-- Capability-scoped public branding. No arbitrary business ID or private data.
CREATE FUNCTION app.read_public_shop_brand(p_kind text,p_key text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app AS $$
DECLARE bid uuid;
BEGIN
 IF p_kind='booking' THEN
  SELECT id INTO bid FROM app.business WHERE booking_slug=p_key AND status='active';
 ELSIF p_kind='portal' THEN
  SELECT business_id INTO bid FROM app.customer_portal WHERE token_hash=p_key AND revoked_at IS NULL;
 END IF;
 IF bid IS NULL THEN RETURN NULL; END IF;
 PERFORM set_config('app.business_id',bid::text,true);
 IF p_kind='portal' AND app.read_customer_portal(p_key) IS NULL THEN RETURN NULL; END IF;
 RETURN (SELECT coalesce(workflow_settings->'brand','{}'::jsonb)||jsonb_build_object('phone',phone_e164)
  FROM app.business WHERE id=bid AND status='active');
END $$;
REVOKE ALL ON FUNCTION app.read_public_shop_brand(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.read_public_shop_brand(text,text) TO app_user;
