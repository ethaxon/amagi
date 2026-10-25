DO $roles$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'amagi_scoped_access') THEN
        CREATE ROLE amagi_scoped_access NOLOGIN NOINHERIT;
    END IF;
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'amagi') THEN
        CREATE ROLE amagi LOGIN NOINHERIT;
    END IF;

    IF EXISTS (
        SELECT FROM pg_roles
        WHERE rolname IN ('amagi', 'amagi_scoped_access')
          AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication
               OR rolcanlogin <> (rolname = 'amagi'))
    ) OR EXISTS (
        SELECT FROM pg_auth_members membership
        JOIN pg_roles member ON member.oid = membership.member
        JOIN pg_roles granted ON granted.oid = membership.roleid
        WHERE member.rolname IN ('amagi', 'amagi_scoped_access')
          AND NOT (member.rolname = 'amagi' AND granted.rolname = 'amagi_scoped_access')
    ) OR EXISTS (
        SELECT FROM pg_database db
        JOIN pg_roles owner ON owner.oid = db.datdba
        WHERE db.datname = current_database()
          AND owner.rolname IN ('amagi', 'amagi_scoped_access')
    ) OR EXISTS (
        SELECT FROM pg_class object
        JOIN pg_namespace ns ON ns.oid = object.relnamespace
        JOIN pg_roles owner ON owner.oid = object.relowner
        WHERE ns.nspname = 'public'
          AND owner.rolname IN ('amagi', 'amagi_scoped_access')
    ) THEN
        RAISE EXCEPTION 'Existing Amagi database roles have incompatible privileges or ownership';
    END IF;
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO amagi', current_database());
    EXECUTE format(
        'ALTER ROLE amagi IN DATABASE %I SET role = ''amagi_scoped_access''',
        current_database()
    );
END
$roles$;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM amagi;
GRANT USAGE ON SCHEMA public TO amagi_scoped_access;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO amagi_scoped_access;
GRANT amagi_scoped_access TO amagi WITH ADMIN FALSE, INHERIT FALSE, SET TRUE;
REVOKE ALL ON TABLE public.seaql_migrations FROM amagi_scoped_access;
