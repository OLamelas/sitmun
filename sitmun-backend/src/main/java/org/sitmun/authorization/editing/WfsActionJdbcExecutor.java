package org.sitmun.authorization.editing;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.Arrays;
import java.util.List;
import java.util.Properties;
import org.sitmun.authorization.proxy.sql.BoundSql;
import org.sitmun.domain.database.DatabaseConnection;
import org.sitmun.proxy.contract.JdbcBindings;
import org.springframework.stereotype.Component;

/** Dedicated write path; the ordinary JDBC proxy remains read-only. */
@Component
class WfsActionJdbcExecutor {
  enum Outcome { success, failed, unknown }

  Outcome execute(DatabaseConnection target, List<BoundSql> rows) {
    Properties properties = new Properties();
    if (target.getUser() != null) properties.setProperty("user", target.getUser());
    if (target.getPassword() != null) properties.setProperty("password", target.getPassword());
    properties.setProperty("connectTimeout", "5");
    properties.setProperty("socketTimeout", "30");
    Connection connection;
    try {
      connection = DriverManager.getConnection(target.getUrl(), properties);
    } catch (SQLException failure) {
      return Outcome.failed;
    }
    try {
      if (!"PostgreSQL".equals(JdbcBindings.productName(connection))) return Outcome.failed;
      return execute(connection, rows);
    } finally {
      try { connection.close(); } catch (SQLException ignored) { /* Closing cannot undo a confirmed commit. */ }
    }
  }

  static Outcome execute(Connection connection, List<BoundSql> rows) {
    boolean committing = false;
    try {
      connection.setAutoCommit(false);
      executeBatch(connection, rows);
      committing = true;
      connection.commit();
      return Outcome.success;
    } catch (SQLException failure) {
      try { connection.rollback(); } catch (SQLException uncertain) { return Outcome.unknown; }
      return committing ? Outcome.unknown : Outcome.failed;
    }
  }

  private static void executeBatch(Connection connection, List<BoundSql> rows) throws SQLException {
    String sql = rows.get(0).sql();
    try (var statement = connection.prepareStatement(sql)) {
      statement.setQueryTimeout(20);
      for (BoundSql row : rows) {
        if (!sql.equals(row.sql())) throw new SQLException("Inconsistent batch statement");
        for (int i = 0; i < row.parameters().size(); i++) {
          JdbcBindings.bind(statement, i + 1, row.parameters().get(i), "PostgreSQL");
        }
        statement.addBatch();
      }
      int[] counts = statement.executeBatch();
      if (counts.length != rows.size() || Arrays.stream(counts).anyMatch(count -> count != 1)) {
        throw new SQLException("Every selected row must affect exactly one target row");
      }
    }
  }
}
