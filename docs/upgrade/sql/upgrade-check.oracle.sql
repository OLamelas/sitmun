-- SITMUN upgrade check for Oracle. It only reads; it changes nothing.
--
--   sqlplus -s <user>/<password>@//<host>:1521/<service> @upgrade-check.oracle.sql <code>
--
-- <code> is the language your catalogue texts are written in, for example ca, es or en.
-- Leave <code> out to see what the database has configured.
-- See docs/upgrade/README.md.
SET VERIFY OFF FEEDBACK OFF HEADING OFF PAGESIZE 0 LINESIZE 400 TAB OFF
-- WRAPPED keeps the leading spaces of each line.
SET SERVEROUTPUT ON FORMAT WRAPPED
-- Makes &1 empty when no argument is given, instead of prompting for it.
COLUMN 1 NEW_VALUE 1 NOPRINT
SELECT '' "1" FROM dual WHERE ROWNUM = 0;

DECLARE
  language VARCHAR2(50) := TRIM('&1');
  server NUMBER;
  found NUMBER;
  installed VARCHAR2(60);
  from_12x BOOLEAN := FALSE;
  stored VARCHAR2(250);
  known NUMBER;
  shared VARCHAR2(4000);
  problems NUMBER := 0;

  PROCEDURE say(line VARCHAR2) IS
  BEGIN
    DBMS_OUTPUT.PUT_LINE(line);
  END;

  -- Dynamic SQL throughout: Oracle compiles a static query before it knows whether the table exists.
  FUNCTION has_row(changeset VARCHAR2) RETURN BOOLEAN IS
    n NUMBER;
  BEGIN
    EXECUTE IMMEDIATE 'SELECT COUNT(*) FROM databasechangelog WHERE author = ''sitmun'' AND id = :id' INTO n USING changeset;
    RETURN n > 0;
  END;
BEGIN
  SELECT TO_NUMBER(REGEXP_SUBSTR(MAX(version), '^[0-9]+')) INTO server
  FROM product_component_version WHERE product LIKE 'Oracle%';
  say('SITMUN upgrade check');
  say('  Database server:    Oracle ' || server);
  SELECT COUNT(*) INTO found FROM user_tables WHERE table_name IN ('DATABASECHANGELOG', 'STM_APP');
  IF found < 2 THEN
    say('  Installed version:  none found');
    say('RESULT: this is not a SITMUN schema, or it is empty. There is nothing to upgrade: start the current version to install it.');
    RETURN;
  END IF;
  IF has_row('upgrade-version-check-oracle') THEN
    installed := '1.3.0 or later';
  ELSIF has_row('25-fix-auth-mode-swap') THEN
    from_12x := TRUE;
    IF has_row('22c_document_export_codelists') OR has_row('26c_document_export_codelists') THEN
      installed := '1.2.9';
    ELSE
      installed := '1.2.9, whose install stopped at changeset 22c';
    END IF;
  ELSIF has_row('08-application-responsible-institution') THEN
    installed := '1.2.8';
    from_12x := TRUE;
  ELSIF has_row('33') THEN
    say('  Installed version:  a development profile database');
    say('RESULT: CANNOT UPGRADE. A database installed from the stack development profile has no upgrade.');
    RETURN;
  ELSIF has_row('8') AND has_row('21') THEN
    installed := '1.1.1 to 1.2.1';
    from_12x := TRUE;
  ELSIF has_row('8') THEN
    say('  Installed version:  1.1.0, not fully installed');
    say('RESULT: CANNOT UPGRADE. A 1.1.0 install that stopped has no upgrade. See note 3 of the upgrade guide.');
    RETURN;
  ELSIF has_row('1') THEN
    installed := '1.2.2 to 1.2.7';
    from_12x := TRUE;
  ELSE
    say('  Installed version:  not recognised');
    say('RESULT: CANNOT UPGRADE. The changelog of this schema is not one a SITMUN release writes.');
    RETURN;
  END IF;
  say('  Installed version:  ' || installed);
  IF NOT from_12x THEN
    say('RESULT: READY. Back up the database and start the current version.');
    RETURN;
  END IF;

  BEGIN
    EXECUTE IMMEDIATE 'SELECT cnf_value FROM stm_conf WHERE cnf_name = ''language.default''' INTO stored;
  EXCEPTION
    WHEN NO_DATA_FOUND THEN
      stored := NULL;
  END;
  EXECUTE IMMEDIATE 'SELECT COUNT(*) FROM stm_language WHERE lan_shortname = :code' INTO known USING NVL(language, stored);
  IF stored IS NULL THEN
    problems := problems + 1;
    say('  Default language:   PROBLEM  STM_CONF has no language.default row. Add it with the language of your texts');
  ELSIF language IS NULL THEN
    problems := problems + 1;
    say('  Default language:   PROBLEM  the database says "' || stored || '". If your texts are in that language, set SITMUN_UPGRADE_DEFAULT_LANGUAGE='
      || stored || ' and run this check with ' || stored || ' as its argument');
  ELSIF stored <> language THEN
    problems := problems + 1;
    say('  Default language:   PROBLEM  you gave "' || language || '" and STM_CONF language.default is "' || stored || '". Make them the same');
  ELSIF known = 0 THEN
    problems := problems + 1;
    say('  Default language:   PROBLEM  "' || language || '" is not a language in STM_LANGUAGE');
  ELSE
    say('  Default language:   OK       ' || language || '; set SITMUN_UPGRADE_DEFAULT_LANGUAGE=' || language);
  END IF;

  EXECUTE IMMEDIATE
    'SELECT LISTAGG(geo_id, '', '') WITHIN GROUP (ORDER BY geo_id) FROM stm_geoinfo
     WHERE geo_styid IN (SELECT geo_styid FROM stm_geoinfo WHERE geo_styid IS NOT NULL GROUP BY geo_styid HAVING COUNT(*) > 1)'
    INTO shared;
  IF shared IS NOT NULL THEN
    problems := problems + 1;
    say('  Layer styles:       PROBLEM  layers ' || shared || ' share a style (GEO_STYID). Give each its own');
  ELSE
    say('  Layer styles:       OK');
  END IF;

  IF installed = '1.2.2 to 1.2.7' THEN
    IF server < 23 THEN
      say('  Oracle before 23ai: NOTE     only 1.2.7 installs on this server as shipped. If this is 1.2.2 to 1.2.6, its schema was corrected by hand: see note 2 of the upgrade guide');
    END IF;
  ELSIF installed LIKE '%22c' THEN
    say('  Oracle before 23ai: NOTE     the upgrade adds what the stopped install lacks. See note 1 of the upgrade guide');
  END IF;

  IF installed = '1.1.1 to 1.2.1' THEN
    say('  Older schema:       NOTE     the upgrade first converts this database to the 1.2.2 schema. It stops, changing nothing, and lists the columns if one that becomes required is empty');
  END IF;

  IF problems = 0 THEN
    say('RESULT: READY. Back up the database and start the current version.');
  ELSE
    say('RESULT: NOT READY. Fix the ' || problems || ' PROBLEM line(s) above and run this check again.');
  END IF;
END;
/
EXIT
