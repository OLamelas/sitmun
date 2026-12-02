package org.sitmun.authorization.editing;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.sql.Types;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.sitmun.authorization.proxy.sql.BoundSql;
import org.sitmun.proxy.contract.JdbcParameter;

class WfsActionJdbcExecutorTest {
  private static final String SQL = "INSERT INTO property (ref) VALUES (?)";
  private static final List<BoundSql> ROWS = List.of(
      new BoundSql(SQL, List.of(new JdbcParameter(Types.VARCHAR, "0012"))),
      new BoundSql(SQL, List.of(new JdbcParameter(Types.VARCHAR, "0013"))));

  @Test
  void rollsBackTheWholeBatchOnFailure() throws Exception {
    Connection connection = mock(Connection.class);
    PreparedStatement statement = mock(PreparedStatement.class);
    when(connection.prepareStatement(SQL)).thenReturn(statement);
    when(statement.executeBatch()).thenThrow(new SQLException());
    assertThat(WfsActionJdbcExecutor.execute(connection, ROWS)).isEqualTo(WfsActionJdbcExecutor.Outcome.failed);
    verify(statement, times(2)).addBatch();
    verify(connection).rollback();
    verify(connection, never()).commit();
  }

  @Test
  void reportsUncertainCommitAndNeverAutomaticallyRepeatsTheBatch() throws Exception {
    Connection connection = mock(Connection.class);
    PreparedStatement statement = mock(PreparedStatement.class);
    when(connection.prepareStatement(SQL)).thenReturn(statement);
    when(statement.executeBatch()).thenReturn(new int[]{1, 1});
    doThrow(new SQLException()).when(connection).commit();
    assertThat(WfsActionJdbcExecutor.execute(connection, ROWS)).isEqualTo(WfsActionJdbcExecutor.Outcome.unknown);
    verify(statement).executeBatch();
  }
}
