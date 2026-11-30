package org.sitmun.domain.cartography;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.ResultSet;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import javax.sql.DataSource;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

/**
 * Without an index on the child column, deleting a cartography makes Oracle lock each child table
 * (#358) and makes PostgreSQL read each child table in full. H2 indexes foreign keys by itself.
 */
@SpringBootTest
@DisplayName("Foreign keys into STM_GEOINFO are indexed (H2/Postgres/Oracle)")
class CartographyForeignKeyIndexIT {

  private static final String PARENT = "STM_GEOINFO";

  @Autowired private DataSource dataSource;

  @Test
  @DisplayName("every foreign key into STM_GEOINFO has an index that starts with its column")
  void everyForeignKeyIntoGeoinfoIsIndexed() throws Exception {
    try (Connection connection = dataSource.getConnection()) {
      DatabaseMetaData meta = connection.getMetaData();
      String schema = connection.getSchema();
      List<String> foreignKeys = foreignKeysInto(meta, schema);
      // Nine since 1.3.1 dropped the foreign keys of STM_LOG, LOG_GIID among them.
      assertThat(foreignKeys)
          .as("foreign keys into %s", PARENT)
          .hasSizeGreaterThanOrEqualTo(9)
          .doesNotContain("STM_LOG.LOG_GIID");

      List<String> unindexed = new ArrayList<>();
      for (String foreignKey : foreignKeys) {
        String[] tableAndColumn = foreignKey.split("\\.");
        if (!leadingIndexColumns(meta, schema, tableAndColumn[0]).contains(tableAndColumn[1])) {
          unindexed.add(foreignKey);
        }
      }
      assertThat(unindexed).as("foreign keys into %s without an index", PARENT).isEmpty();
    }
  }

  private static List<String> foreignKeysInto(DatabaseMetaData meta, String schema)
      throws Exception {
    List<String> keys = new ArrayList<>();
    try (ResultSet rs = meta.getExportedKeys(null, schema, name(meta, PARENT))) {
      while (rs.next()) {
        keys.add(upper(rs.getString("FKTABLE_NAME")) + "." + upper(rs.getString("FKCOLUMN_NAME")));
      }
    }
    return keys;
  }

  private static List<String> leadingIndexColumns(
      DatabaseMetaData meta, String schema, String table) throws Exception {
    List<String> columns = new ArrayList<>();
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
