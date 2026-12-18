package org.sitmun.infrastructure.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.file.Path;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.List;
import java.util.UUID;
import javax.sql.DataSource;
import liquibase.Contexts;
import liquibase.Liquibase;
import liquibase.database.DatabaseFactory;
import liquibase.database.jvm.JdbcConnection;
import liquibase.resource.CompositeResourceAccessor;
import liquibase.resource.DirectoryResourceAccessor;
import org.h2.jdbcx.JdbcDataSource;
import org.junit.jupiter.api.Test;

class WfsAttributeEditTaskMigrationTest {

  private static final Path PROJECT_ROOT = Path.of(".").toAbsolutePath().normalize();
  private static final String CHANGELOG = "db/changelog-test/db.changelog-master.yaml";
  private static final String PRE_RELEASE_ID = "test-sequence-counters-before-releases";
  private static final String HISTORICAL_PRE_RELEASE_CHECKSUM =
      "9:f0e63a37ecc0559c29622ae27193cf58";
  private static final String CHANGESET_ID = "1.3.1-wfs-attribute-edit-task";
  private static final List<String> TRANSLATIONS =
      List.of(
          "Formulari d’edició WFS",
          "Formulario de edición WFS",
          "Formulaire d’édition WFS",
          "Formulari d'edició WFS",
          "Formulário de edição WFS");

  @Test
  void cleanDatabaseCreatesOneLinkedTaskWithFiveTranslationsAndNoAssignments() throws Exception {
    var dataSource = createAndApply();

    assertTaskContract(dataSource);
    assertThat(count(
            dataSource,
            "SELECT COUNT(*) FROM STM_TASK WHERE TAS_NAME = 'WFSEditAdvanced' AND TAS_PARAMS IS NULL"))
        .isOne();
    assertThat(count(dataSource, "SELECT COUNT(*) FROM STM_ROL_TSK WHERE RTS_TASKID = " + taskId(dataSource)))
        .isZero();
    assertThat(count(dataSource, "SELECT COUNT(*) FROM STM_AVAIL_TSK WHERE ATS_TASKID = " + taskId(dataSource)))
        .isZero();
    assertThat(sequence(dataSource, "TUI_ID"))
        .isGreaterThan(count(dataSource, "SELECT MAX(TUI_ID) FROM STM_TSK_UI"));
    assertThat(sequence(dataSource, "TAS_ID"))
        .isGreaterThan(count(dataSource, "SELECT MAX(TAS_ID) FROM STM_TASK"));
    assertThat(sequence(dataSource, "TRA_ID"))
        .isGreaterThan(count(dataSource, "SELECT MAX(TRA_ID) FROM STM_TRANSLATION"));
  }

  @Test
  void rerunningLiquibaseDoesNotDuplicateTheTask() throws Exception {
    var dataSource = createAndApply();
    var before = snapshot(dataSource);

    applyLiquibase(dataSource);

    assertThat(snapshot(dataSource)).isEqualTo(before);
    assertTaskContract(dataSource);
  }

  @Test
  void existingControlFailsInsteadOfMarkingTheMigrationAsExecuted() throws Exception {
    var dataSource = createAndApply();
    execute(dataSource, "DELETE FROM DATABASECHANGELOG WHERE ID = '" + CHANGESET_ID + "'");
    var before = snapshot(dataSource);

    assertThatThrownBy(() -> applyLiquibase(dataSource))
        .hasMessageContaining("Cannot create WFSEditAdvanced");
    assertThat(snapshot(dataSource)).isEqualTo(before);
    assertThat(count(dataSource, "SELECT COUNT(*) FROM DATABASECHANGELOG WHERE ID = '"
        + CHANGESET_ID + "'")).isZero();
  }

  @Test
  void missingCounterFailsBeforeInsertingAnything() throws Exception {
    var dataSource = createAndApply();
    execute(dataSource, "DELETE FROM STM_TRANSLATION WHERE TRA_ELEID = " + taskId(dataSource)
        + " AND TRA_COLUMN = 'Task.name'");
    execute(dataSource, "DELETE FROM STM_TASK WHERE TAS_NAME = 'WFSEditAdvanced'");
    execute(dataSource, "DELETE FROM STM_TSK_UI WHERE TUI_NAME = 'sitmun.WFSEditAdvanced'");
    execute(dataSource, "DELETE FROM STM_SEQUENCE WHERE SEQ_NAME = 'TAS_ID'");
    execute(dataSource, "DELETE FROM DATABASECHANGELOG WHERE ID = '" + CHANGESET_ID + "'");

    assertThatThrownBy(() -> applyLiquibase(dataSource))
        .hasMessageContaining("Cannot create WFSEditAdvanced");
    assertThat(count(dataSource, "SELECT COUNT(*) FROM STM_TSK_UI"
        + " WHERE TUI_NAME = 'sitmun.WFSEditAdvanced'")).isZero();
    assertThat(count(dataSource, "SELECT COUNT(*) FROM STM_TASK"
        + " WHERE TAS_NAME = 'WFSEditAdvanced'")).isZero();
  }

  @Test
  void acceptsTheHistoricalPreReleaseChecksumWithoutReexecutingIt() throws Exception {
    var dataSource = createAndApply();
    execute(
        dataSource,
        "UPDATE DATABASECHANGELOG SET MD5SUM = '"
            + HISTORICAL_PRE_RELEASE_CHECKSUM
            + "' WHERE ID = '"
            + PRE_RELEASE_ID
            + "' AND AUTHOR = 'sitmun'");
    execute(dataSource, "UPDATE STM_SEQUENCE SET SEQ_COUNT = 50000 WHERE SEQ_NAME = 'TUI_ID'");
    var before = snapshot(dataSource);

    applyLiquibase(dataSource);

    assertThat(snapshot(dataSource)).isEqualTo(before);
    assertThat(count(dataSource, "SELECT COUNT(*) FROM DATABASECHANGELOG"
        + " WHERE ID = '" + PRE_RELEASE_ID + "' AND AUTHOR = 'sitmun'")).isOne();
    assertThat(sequence(dataSource, "TUI_ID")).isEqualTo(50000);
  }

  @Test
  void preReleasePreparationSkipsExistingCountersWithoutDuplicatesOrRewrites() throws Exception {
    var dataSource = createAndApply();
    execute(
        dataSource,
        "DELETE FROM DATABASECHANGELOG WHERE ID = '"
            + PRE_RELEASE_ID
            + "' AND AUTHOR = 'sitmun'");
    execute(dataSource, "UPDATE STM_SEQUENCE SET SEQ_COUNT = 50000 WHERE SEQ_NAME = 'TUI_ID'");
    execute(dataSource, "UPDATE STM_SEQUENCE SET SEQ_COUNT = 50001 WHERE SEQ_NAME = 'TAS_ID'");
    execute(dataSource, "UPDATE STM_SEQUENCE SET SEQ_COUNT = 50002 WHERE SEQ_NAME = 'TRA_ID'");
    var before = snapshot(dataSource);

    applyLiquibase(dataSource);

    assertThat(snapshot(dataSource)).isEqualTo(before);
    assertThat(count(dataSource, "SELECT COUNT(*) FROM STM_SEQUENCE")).isEqualTo(43);
    assertThat(sequence(dataSource, "TUI_ID")).isEqualTo(50000);
    assertThat(sequence(dataSource, "TAS_ID")).isEqualTo(50001);
    assertThat(sequence(dataSource, "TRA_ID")).isEqualTo(50002);
    assertThat(count(dataSource, "SELECT COUNT(*) FROM DATABASECHANGELOG"
        + " WHERE ID = '" + PRE_RELEASE_ID + "' AND AUTHOR = 'sitmun'")).isOne();
  }

  private static void assertTaskContract(DataSource dataSource) throws SQLException {
    List<Integer> taskIds =
        queryInts(dataSource, "SELECT TAS_ID FROM STM_TASK WHERE TAS_NAME = 'WFSEditAdvanced'");
    assertThat(taskIds).hasSize(1);
    int taskId = taskIds.get(0);
    assertThat(queryInts(dataSource, "SELECT TUI_ID FROM STM_TSK_UI"
        + " WHERE TUI_NAME = 'sitmun.WFSEditAdvanced'")).hasSize(1);
    assertThat(count(dataSource, "SELECT COUNT(*) FROM STM_TASK task JOIN STM_TSK_UI ui"
        + " ON ui.TUI_ID = task.TAS_TUIID"
         + " WHERE task.TAS_ID = " + taskId
         + " AND task.TAS_GTASKID = 1 AND task.TAS_TTASKID = 1"
         + " AND task.TAS_SERID IS NULL AND task.TAS_CONNID IS NULL"
         + " AND task.TAS_GIID IS NULL"
        + " AND ui.TUI_TOOLTIP = 'WFSEditAdvanced' AND ui.TUI_ORDER = 0 AND ui.TUI_TYPE IS NULL"))
        .isOne();
    List<String> translations =
        queryStrings(
            dataSource,
            "SELECT TRA_NAME FROM STM_TRANSLATION"
                + " WHERE TRA_ELEID = "
                + taskId
                + " AND TRA_COLUMN = 'Task.name'");
    assertThat(translations).containsExactlyInAnyOrderElementsOf(TRANSLATIONS);
  }

  private static DataSource createDataSource() {
    var dataSource = new JdbcDataSource();
    dataSource.setURL("jdbc:h2:mem:wfs-migration-" + UUID.randomUUID() + ";DB_CLOSE_DELAY=-1");
    dataSource.setUser("sa");
    return dataSource;
  }

  private static DataSource createAndApply() throws Exception {
    var dataSource = createDataSource();
    applyLiquibase(dataSource);
    return dataSource;
  }

  private static void applyLiquibase(DataSource dataSource) throws Exception {
    try (var connection = dataSource.getConnection()) {
      var database =
          DatabaseFactory.getInstance()
              .findCorrectDatabaseImplementation(new JdbcConnection(connection));
      var resources =
          new CompositeResourceAccessor(
              new DirectoryResourceAccessor(PROJECT_ROOT.resolve("src/test/resources")),
              new DirectoryResourceAccessor(PROJECT_ROOT.resolve("src/main/resources")));
      try (var liquibase = new Liquibase(CHANGELOG, resources, database)) {
        liquibase.update(new Contexts());
      }
    }
  }

  private static int taskId(DataSource dataSource) throws SQLException {
    var ids = queryInts(dataSource, "SELECT TAS_ID FROM STM_TASK WHERE TAS_NAME = 'WFSEditAdvanced'");
    assertThat(ids).hasSize(1);
    return ids.get(0);
  }

  private static long sequence(DataSource dataSource, String name) throws SQLException {
    return count(dataSource, "SELECT SEQ_COUNT FROM STM_SEQUENCE WHERE SEQ_NAME = '" + name + "'");
  }

  private static Snapshot snapshot(DataSource dataSource) throws SQLException {
    return new Snapshot(
        queryInts(dataSource, "SELECT TAS_ID FROM STM_TASK ORDER BY TAS_ID"),
        queryInts(dataSource, "SELECT TUI_ID FROM STM_TSK_UI ORDER BY TUI_ID"),
        queryInts(dataSource, "SELECT TRA_ID FROM STM_TRANSLATION ORDER BY TRA_ID"),
        count(dataSource, "SELECT SEQ_COUNT FROM STM_SEQUENCE WHERE SEQ_NAME = 'TAS_ID'"),
        count(dataSource, "SELECT SEQ_COUNT FROM STM_SEQUENCE WHERE SEQ_NAME = 'TUI_ID'"),
        count(dataSource, "SELECT SEQ_COUNT FROM STM_SEQUENCE WHERE SEQ_NAME = 'TRA_ID'"));
  }

  private record Snapshot(
      List<Integer> taskIds,
      List<Integer> uiIds,
      List<Integer> translationIds,
      long taskSequence,
      long uiSequence,
      long translationSequence) {}

  private static void execute(DataSource dataSource, String sql) throws SQLException {
    try (var connection = dataSource.getConnection();
        Statement statement = connection.createStatement()) {
      statement.executeUpdate(sql);
    }
  }

  private static long count(DataSource dataSource, String sql) throws SQLException {
    try (var connection = dataSource.getConnection();
        Statement statement = connection.createStatement();
        ResultSet result = statement.executeQuery(sql)) {
      assertThat(result.next()).isTrue();
      return result.getLong(1);
    }
  }

  private static List<Integer> queryInts(DataSource dataSource, String sql) throws SQLException {
    try (var connection = dataSource.getConnection();
        Statement statement = connection.createStatement();
        ResultSet result = statement.executeQuery(sql)) {
      var values = new java.util.ArrayList<Integer>();
      while (result.next()) values.add(result.getInt(1));
      return values;
    }
  }

  private static List<String> queryStrings(DataSource dataSource, String sql) throws SQLException {
    try (var connection = dataSource.getConnection();
        Statement statement = connection.createStatement();
        ResultSet result = statement.executeQuery(sql)) {
      var values = new java.util.ArrayList<String>();
      while (result.next()) values.add(result.getString(1));
      return values;
    }
  }
}
