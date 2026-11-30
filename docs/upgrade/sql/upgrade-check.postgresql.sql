-- SITMUN upgrade check for PostgreSQL. It only reads; it changes nothing.
--
--   psql -h <host> -U <user> -d <database> -v language=<code> -f upgrade-check.postgresql.sql
--
-- <code> is the language your catalogue texts are written in, for example ca, es or en.
-- Leave -v language out to see what the database has configured.
-- See docs/upgrade/README.md.
\if :{?language}
\else
\set language ''
\endif
SET client_min_messages = notice;
SET sitmun.upgrade_language = :'language';

DO $$
DECLARE
  language text := NULLIF(TRIM(current_setting('sitmun.upgrade_language')), '');
  marks text[];
  installed text;
  from_12x boolean := false;
  stored text;
  known integer;
  shared text;
  problems integer := 0;
BEGIN
  RAISE NOTICE 'SITMUN upgrade check';
  RAISE NOTICE '  Database server:    PostgreSQL %', current_setting('server_version');
  IF to_regclass('databasechangelog') IS NULL OR to_regclass('stm_app') IS NULL THEN
    RAISE NOTICE '  Installed version:  none found';
    RAISE NOTICE 'RESULT: this is not a SITMUN database, or it is empty. There is nothing to upgrade: start the current version to install it.';
    RETURN;
  END IF;
  SELECT array_agg(id) INTO marks FROM databasechangelog
  WHERE author = 'sitmun'
    AND id IN ('1', '8', '21', '33', '08-application-responsible-institution', '25-fix-auth-mode-swap', 'upgrade-version-check-postgresql');
  marks := COALESCE(marks, ARRAY[]::text[]);
  IF 'upgrade-version-check-postgresql' = ANY (marks) THEN
    installed := '1.3.0 or later';
  ELSIF '25-fix-auth-mode-swap' = ANY (marks) THEN
    installed := '1.2.9';
    from_12x := true;
  ELSIF '08-application-responsible-institution' = ANY (marks) THEN
    installed := '1.2.8';
    from_12x := true;
  ELSIF '33' = ANY (marks) THEN
    RAISE NOTICE '  Installed version:  a development profile database';
    RAISE NOTICE 'RESULT: CANNOT UPGRADE. A database installed from the stack development profile has no upgrade.';
    RETURN;
  ELSIF '8' = ANY (marks) AND '21' = ANY (marks) THEN
    installed := '1.1.1 to 1.2.1';
    from_12x := true;
  ELSIF '8' = ANY (marks) THEN
    RAISE NOTICE '  Installed version:  1.1.0, not fully installed';
    RAISE NOTICE 'RESULT: CANNOT UPGRADE. A 1.1.0 install that stopped has no upgrade. See note 3 of the upgrade guide.';
    RETURN;
  ELSIF '1' = ANY (marks) THEN
    installed := '1.2.2 to 1.2.7';
    from_12x := true;
  ELSE
    RAISE NOTICE '  Installed version:  not recognised';
    RAISE NOTICE 'RESULT: CANNOT UPGRADE. The changelog of this database is not one a SITMUN release writes.';
    RETURN;
  END IF;
  RAISE NOTICE '  Installed version:  %', installed;
  IF NOT from_12x THEN
    RAISE NOTICE 'RESULT: READY. Back up the database and start the current version.';
    RETURN;
  END IF;

  SELECT cnf_value INTO stored FROM stm_conf WHERE cnf_name = 'language.default';
  SELECT COUNT(*) INTO known FROM stm_language WHERE lan_shortname = COALESCE(language, stored);
  IF stored IS NULL THEN
    problems := problems + 1;
    RAISE NOTICE '  Default language:   PROBLEM  STM_CONF has no language.default row. Add it with the language of your texts%',
      CASE WHEN language IS NULL THEN '' ELSE ' (' || language || ')' END;
  ELSIF language IS NULL THEN
    problems := problems + 1;
    RAISE NOTICE '  Default language:   PROBLEM  the database says "%". If your texts are in that language, set SITMUN_UPGRADE_DEFAULT_LANGUAGE=% and run this check with -v language=%',
      stored, stored, stored;
  ELSIF stored <> language THEN
    problems := problems + 1;
    RAISE NOTICE '  Default language:   PROBLEM  you gave "%" and STM_CONF language.default is "%". Make them the same', language, stored;
  ELSIF known = 0 THEN
    problems := problems + 1;
    RAISE NOTICE '  Default language:   PROBLEM  "%" is not a language in STM_LANGUAGE', language;
  ELSE
    RAISE NOTICE '  Default language:   OK       %; set SITMUN_UPGRADE_DEFAULT_LANGUAGE=%', language, language;
  END IF;

  SELECT string_agg(geo_id::text, ', ' ORDER BY geo_id) INTO shared FROM stm_geoinfo
  WHERE geo_styid IN (SELECT geo_styid FROM stm_geoinfo WHERE geo_styid IS NOT NULL GROUP BY geo_styid HAVING COUNT(*) > 1);
  IF shared IS NOT NULL THEN
    problems := problems + 1;
    RAISE NOTICE '  Layer styles:       PROBLEM  layers % share a style (GEO_STYID). Give each its own', shared;
  ELSE
    RAISE NOTICE '  Layer styles:       OK';
  END IF;


  IF installed = '1.1.1 to 1.2.1' THEN
    RAISE NOTICE '  Older schema:       NOTE     the upgrade first converts this database to the 1.2.2 schema. It stops, changing nothing, and lists the columns if one that becomes required is empty';
  END IF;

  IF problems = 0 THEN
    RAISE NOTICE 'RESULT: READY. Back up the database and start the current version.';
  ELSE
    RAISE NOTICE 'RESULT: NOT READY. Fix the % PROBLEM line(s) above and run this check again.', problems;
  END IF;
END $$;
