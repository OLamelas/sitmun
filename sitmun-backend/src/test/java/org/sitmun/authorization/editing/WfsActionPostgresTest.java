package org.sitmun.authorization.editing;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.DriverManager;
import java.sql.Types;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.sitmun.authorization.proxy.sql.BoundSql;
import org.sitmun.proxy.contract.JdbcParameter;

class WfsActionPostgresTest {
  private static final String INSERT =
      "INSERT INTO sitmun_action_test (reference, area) VALUES (?, ?)";

  @Test
  @EnabledIfEnvironmentVariable(named = "SITMUN_WFS_ACTION_POSTGRES_URL", matches = "jdbc:postgresql:.*")
  void writesACompleteBatchAndRollsBackWhenTheSecondRowFails() throws Exception {
    try (var connection = DriverManager.getConnection(System.getenv("SITMUN_WFS_ACTION_POSTGRES_URL"),
        System.getenv("SITMUN_WFS_ACTION_POSTGRES_USER"), System.getenv("SITMUN_WFS_ACTION_POSTGRES_PASSWORD"));
        var statement = connection.createStatement()) {
      assertThat(connection.getMetaData().getDatabaseProductName()).isEqualTo("PostgreSQL");
      statement.execute("CREATE TEMP TABLE sitmun_action_test (reference text PRIMARY KEY, area integer CHECK (area > 0))");
      assertThat(WfsActionJdbcExecutor.execute(connection, List.of(row("0012", 80), row("0013", -1))))
          .isEqualTo(WfsActionJdbcExecutor.Outcome.failed);
      try (var result = statement.executeQuery("SELECT count(*) FROM sitmun_action_test")) {
        assertThat(result.next()).isTrue();
        assertThat(result.getInt(1)).isZero();
      }
      assertThat(WfsActionJdbcExecutor.execute(connection, List.of(row("0012", 80), row("0013", 120))))
          .isEqualTo(WfsActionJdbcExecutor.Outcome.success);
      try (var result = statement.executeQuery("SELECT reference FROM sitmun_action_test ORDER BY reference")) {
        assertThat(result.next()).isTrue();
        assertThat(result.getString(1)).isEqualTo("0012");
        assertThat(result.next()).isTrue();
        assertThat(result.getString(1)).isEqualTo("0013");
        assertThat(result.next()).isFalse();
      }
    }
  }

  private static BoundSql row(String reference, int area) {
    return new BoundSql(INSERT, List.of(new JdbcParameter(Types.VARCHAR, reference), new JdbcParameter(Types.INTEGER, area)));
  }
}
