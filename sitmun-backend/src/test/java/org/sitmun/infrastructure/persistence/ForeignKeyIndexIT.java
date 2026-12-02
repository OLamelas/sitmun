package org.sitmun.infrastructure.persistence;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.ResultSet;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.TreeSet;
import javax.sql.DataSource;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

/**
 * Without an index on the child column, deleting a parent row makes Oracle lock the whole child
 * table, so concurrent deletes deadlock (#358), and makes PostgreSQL read the child table in full.
 * H2 indexes foreign keys by itself.
 */
@SpringBootTest
@DisplayName("Every foreign key is indexed (H2/Postgres/Oracle)")
class ForeignKeyIndexIT {

  @Autowired private DataSource dataSource;

  @Test
  @DisplayName("every foreign key has an index that starts with its first column")
  void everyForeignKeyIsIndexed() throws Exception {
    try (Connection connection = dataSource.getConnection()) {
      DatabaseMetaData meta = connection.getMetaData();
      String schema = connection.getSchema();
      List<String> tables = tables(meta, schema);
      assertThat(tables).as("SITMUN tables").contains("STM_GEOINFO", "STM_TASK");

      Set<String> foreignKeys = new TreeSet<>();
      Set<String> unindexed = new TreeSet<>();
      for (String table : tables) {
        Set<String> leading = leadingIndexColumns(meta, schema, table);
        for (String column : foreignKeyFirstColumns(meta, schema, table)) {
          foreignKeys.add(table + "." + column);
          if (!leading.contains(column)) {
            unindexed.add(table + "." + column);
          }
        }
      }
      assertThat(foreignKeys)
          .as("foreign keys")
          .contains("STM_STY_GI.SGI_GIID", "STM_TASK.TAS_SERID");
      assertThat(unindexed).as("foreign keys without an index").isEmpty();
    }
  }

  private static List<String> tables(DatabaseMetaData meta, String schema) throws Exception {
    List<String> tables = new ArrayList<>();
    try (ResultSet rs = meta.getTables(null, schema, name(meta, "STM%"), new String[] {"TABLE"})) {
      while (rs.next()) {
        tables.add(upper(rs.getString("TABLE_NAME")));
      }
    }
    return tables;
  }

  private static Set<String> foreignKeyFirstColumns(
      DatabaseMetaData meta, String schema, String table) throws Exception {
    Set<String> columns = new TreeSet<>();
    try (ResultSet rs = meta.getImportedKeys(null, schema, name(meta, table))) {
      while (rs.next()) {
        if (rs.getShort("KEY_SEQ") == 1) {
          columns.add(upper(rs.getString("FKCOLUMN_NAME")));
        }
      }
    }
    return columns;
  }

  private static Set<String> leadingIndexColumns(DatabaseMetaData meta, String schema, String table)
      throws Exception {
    Set<String> columns = new TreeSet<>();
    // approximate = true: on Oracle, false would run ANALYZE on the table.
    try (ResultSet rs = meta.getIndexInfo(null, schema, name(meta, table), false, true)) {
      while (rs.next()) {
        if (rs.getShort("ORDINAL_POSITION") == 1 && rs.getString("COLUMN_NAME") != null) {
          columns.add(upper(rs.getString("COLUMN_NAME")));
        }
      }
    }
    return columns;
  }

  private static String name(DatabaseMetaData meta, String identifier) throws Exception {
    return meta.storesLowerCaseIdentifiers() ? identifier.toLowerCase(Locale.ROOT) : identifier;
  }

  private static String upper(String identifier) {
    return identifier.toUpperCase(Locale.ROOT);
  }
}
