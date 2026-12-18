package org.sitmun.test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.sitmun.infrastructure.security.core.SecurityConstants.PUBLIC_PRINCIPAL;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.sitmun.domain.application.tree.ApplicationTreeRepository;
import org.sitmun.domain.cartography.Cartography;
import org.sitmun.domain.cartography.CartographyRepository;
import org.sitmun.domain.cartography.permission.CartographyPermission;
import org.sitmun.domain.cartography.permission.CartographyPermissionRepository;
import org.sitmun.domain.role.Role;
import org.sitmun.domain.role.RoleRepository;
import org.sitmun.domain.task.Task;
import org.sitmun.domain.task.TaskRepository;
import org.sitmun.domain.tree.OrderedTree;
import org.sitmun.domain.tree.Tree;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Read-only Liquibase seed canary for H2, PostgreSQL, and Oracle test profiles.
 *
 * <p>Asserts seed-row contracts and {@code STM_SEQUENCE} baselines. Wrong size, missing seed id, or
 * advanced {@code SEQ_COUNT} means seed pollution or changelog drift — fix the polluter; do not
 * weaken these asserts. Deleting rows does not rewind table-generator sequences.
 *
 * <p>Seed-row checks always run (suite-safe pollution oracle). Exact {@code STM_SEQUENCE} baselines
 * are opt-in — table generators advance on allocate even when rows are later deleted — via {@code
 * -Dsitmun.seed-canary.sequences=exact}:
 *
 * <pre>
 * ./gradlew test -x setupGitHooks \
 *   -Dsitmun.seed-canary.sequences=exact \
 *   --tests 'org.sitmun…SuspectedTest' \
 *   --tests 'org.sitmun.test.LiquibaseSeedCanaryTest'
 * </pre>
 *
 * <p>Never mutates data and never resets sequences.
 */
@SpringBootTest
@Tag("seed-canary")
@DisplayName("Liquibase seed canary")
class LiquibaseSeedCanaryTest {

  private static final String POLLUTION =
      "seed pollution or changelog drift — fix the polluter; do not weaken this canary";

  /**
   * Post-Liquibase {@code STM_SEQUENCE} baselines from a clean apply of the test changelog ({@code
   * 04_data} + overlays through {@code 1.3.1-wfs-attribute-edit-task}). Shared across H2/Postgres/Oracle.
   * Update when seed changelogs intentionally change sequence watermarks.
   */
  private static final Map<String, Long> SEQUENCE_BASELINES =
      Map.ofEntries(
          Map.entry("ABC_ID", 10002L),
          Map.entry("AGI_ID", 10012L),
          Map.entry("APP_ID", 10007L),
          Map.entry("ATE_ID", 10003L),
          Map.entry("ATR_ID", 10005L),
          Map.entry("ATS_ID", 10102L),
          Map.entry("BAC_ID", 10002L),
          Map.entry("CNF_ID", 6L),
          Map.entry("COD_ID", 19002L),
          Map.entry("COM_ID", 1L),
          Map.entry("CON_ID", 10002L),
          Map.entry("FGI_ID", 1L),
          Map.entry("GEO_ID", 10012L),
          Map.entry("GGI_ID", 10004L),
          Map.entry("GS_ID", 1L),
          Map.entry("GTS_ID", 10006L),
          Map.entry("GTT_ID", 10005L),
          Map.entry("LAN_ID", 7L),
          Map.entry("LOG_ID", 1L),
          Map.entry("LTR_ID", 8L),
          Map.entry("LTV_ID", 43L),
          Map.entry("PAP_ID", 10023L),
          Map.entry("PGI_ID", 1L),
          Map.entry("POS_ID", 11486L),
          Map.entry("PSE_ID", 10005L),
          Map.entry("PSG_ID", 1L),
          Map.entry("ROL_ID", 10003L),
          Map.entry("SCS_ID", 1L),
          Map.entry("SEC_ID", 1L),
          Map.entry("SER_ID", 10009L),
          Map.entry("SGI_ID", 10004L),
          Map.entry("TAR_ID", 10002L),
          Map.entry("TAS_ID", 10044L),
          Map.entry("TER_ID", 10004L),
          Map.entry("TET_ID", 13L),
          Map.entry("TNO_ID", 10016L),
          Map.entry("TRA_ID", 19302L),
          Map.entry("TRE_ID", 10005L),
          Map.entry("TUI_ID", 10034L),
          Map.entry("TTY_ID", 19L),
          Map.entry("UCO_ID", 10013L),
          Map.entry("USE_ID", 10013L),
          Map.entry("USER_TOKEN_ID", 1L));

  @Autowired private JdbcTemplate jdbc;
  @Autowired private RoleRepository roleRepository;
  @Autowired private ApplicationTreeRepository applicationTreeRepository;
  @Autowired private CartographyRepository cartographyRepository;
  @Autowired private CartographyPermissionRepository cartographyPermissionRepository;
  @Autowired private TaskRepository taskRepository;

  @Test
  @DisplayName("Seed: STM_TREE_NOD rows and Municipal root id 10015")
  void treeNodeSeedIntact() {
    assertThat(count("SELECT COUNT(*) FROM STM_TREE_NOD"))
        .as(POLLUTION + " (STM_TREE_NOD total)")
        .isEqualTo(15);
    assertThat(count("SELECT COUNT(*) FROM STM_TREE_NOD WHERE TNO_TREEID = 10001"))
        .as(POLLUTION + " (tree 10001 nodes)")
        .isEqualTo(14);

    Map<String, Object> node15 =
        jdbc.queryForMap(
            "SELECT TNO_ID, TNO_NAME, TNO_TREEID FROM STM_TREE_NOD WHERE TNO_ID = 10015");
    assertThat(asInt(node15.get("TNO_ID")))
        .as(POLLUTION + " (node 10015 missing)")
        .isEqualTo(10015);
    assertThat(node15.get("TNO_NAME"))
        .as(POLLUTION + " (node 10015 name)")
        .isEqualTo("Municipal root");
    assertThat(asInt(node15.get("TNO_TREEID")))
        .as(POLLUTION + " (node 10015 tree)")
        .isEqualTo(10002);
  }

  @Test
  @DisplayName("Seed: public app/ter 1 trees, cartographies, tasks, permissions")
  void publicAppTerritorySeedIntact() {
    List<Role> roles =
        roleRepository.findRolesByApplicationAndUserAndTerritory(PUBLIC_PRINCIPAL, 10001, 10001);

    List<Tree> trees =
        applicationTreeRepository.findByAppAndRoles(10001, roles).stream()
            .map(OrderedTree::tree)
            .toList();
    assertThat(trees).as(POLLUTION + " (app/ter 1 trees)").hasSize(2);

    List<Cartography> cartographies = cartographyRepository.findByRolesAndTerritory(roles, 10001);
    assertThat(cartographies).as(POLLUTION + " (app/ter 1 cartographies)").hasSize(11);

    List<Task> tasks = taskRepository.findByRolesAndTerritory(roles, 10001);
    assertThat(tasks).as(POLLUTION + " (app/ter 10001 tasks)").hasSize(17);
    assertThat(tasks)
        .as(POLLUTION + " (MIA task ids 10042/10043)")
        .extracting(Task::getId)
        .contains(10042, 10043);

    List<CartographyPermission> permissions =
        cartographyPermissionRepository.findByRolesAndTerritory(roles, 10001);
    assertThat(permissions).as(POLLUTION + " (app/ter 1 permissions)").hasSize(3);
  }

  @Test
  @DisplayName("Seed tasks remain intact alongside the WFS attribute form task")
  void baselineTasksRemainIntactAlongsideWfsAttributeForm() {
    // Fixture rows use ids 10000 through 19999. Every other id is a shipped basic task.
    List<Integer> ids =
        jdbc.query(
            "SELECT TAS_ID FROM STM_TASK WHERE TAS_ID NOT BETWEEN 10000 AND 19999 ORDER BY TAS_ID",
            (rs, rowNum) -> rs.getInt(1));
    assertThat(ids)
        .as(POLLUTION + " (baseline STM_TASK ids)")
        .containsAll(IntStream.rangeClosed(1, 37).boxed().toList())
        .hasSize(38);
    String name =
        jdbc.queryForObject("SELECT TAS_NAME FROM STM_TASK WHERE TAS_ID = 37", String.class);
    assertThat(name).as(POLLUTION + " (task 37)").isEqualTo("More Info Advanced");
  }

  @Test
  @DisplayName("WFS attribute form task: basic control, translations, and no assignments")
  void wfsAttributeEditTaskIsBasicAndUnassigned() {
    List<Map<String, Object>> rows =
        jdbc.queryForList(
            "SELECT task.TAS_ID, task.TAS_NAME, task.TAS_GTASKID, task.TAS_TTASKID,"
                + " ui.TUI_NAME, ui.TUI_TYPE, ui.TUI_TOOLTIP, task.TAS_TUIID"
                + " FROM STM_TASK task JOIN STM_TSK_UI ui ON ui.TUI_ID = task.TAS_TUIID"
                + " WHERE ui.TUI_NAME = 'sitmun.WFSEditAdvanced'");
    assertThat(rows).as(POLLUTION + " (WFS attribute task count)").hasSize(1);

    Map<String, Object> task = rows.get(0);
    int taskId = asInt(task.get("TAS_ID"));
    assertThat(task.get("TAS_NAME")).isEqualTo("WFSEditAdvanced");
    assertThat(task.get("TUI_TOOLTIP")).isEqualTo("WFSEditAdvanced");
    assertThat(task.get("TUI_NAME")).isEqualTo("sitmun.WFSEditAdvanced");
    assertThat(task.get("TUI_TYPE")).isNull();
    assertThat(asInt(task.get("TAS_GTASKID"))).isEqualTo(1);
    assertThat(asInt(task.get("TAS_TTASKID"))).isEqualTo(1);

    List<String> translations =
        jdbc.queryForList(
            "SELECT TRA_NAME FROM STM_TRANSLATION"
                + " WHERE TRA_ELEID = " + taskId + " AND TRA_COLUMN = 'Task.name'",
            String.class);
    assertThat(translations)
        .containsExactlyInAnyOrder(
            "Formulari d’edició WFS",
            "Formulario de edición WFS",
            "Formulaire d’édition WFS",
            "Formulari d'edició WFS",
            "Formulário de edição WFS");
    assertThat(count("SELECT COUNT(*) FROM STM_ROL_TSK WHERE RTS_TASKID = " + taskId))
        .isZero();
    assertThat(count("SELECT COUNT(*) FROM STM_AVAIL_TSK WHERE ATS_TASKID = " + taskId))
        .isZero();
  }

  @Test
  @DisplayName("Seed: document export tasks 31-34 are in group 1 with no UI control")
  void documentExportTasksHaveGroupAndNoUiControl() {
    List<Map<String, Object>> rows =
        jdbc.queryForList(
            "SELECT TAS_ID, TAS_GTASKID, TAS_TUIID FROM STM_TASK"
                + " WHERE TAS_ID BETWEEN 31 AND 34 ORDER BY TAS_ID");
    assertThat(rows).as(POLLUTION + " (tasks 31-34)").hasSize(4);
    assertThat(rows)
        .as(POLLUTION + " (tasks 31-34 group)")
        .allSatisfy(row -> assertThat(asInt(row.get("TAS_GTASKID"))).isEqualTo(1));
    assertThat(rows)
        .as(POLLUTION + " (tasks 31-34 UI control)")
        .allSatisfy(row -> assertThat(row.get("TAS_TUIID")).isNull());
  }

  /**
   * Exact sequence watermarks. Enable with {@code -Dsitmun.seed-canary.sequences=exact} for
   * clean-DB checks and post-flake diagnosis. Disabled in the default suite because allocates
   * advance {@code SEQ_COUNT} even after fixture row deletes.
   */
  @Test
  @Tag("seed-canary-sequences")
  @EnabledIfSystemProperty(named = "sitmun.seed-canary.sequences", matches = "exact")
  @DisplayName("Seed: STM_SEQUENCE baselines (detects committed allocates)")
  void sequenceBaselinesIntact() {
    Map<String, Long> actual = loadSequences();

    assertThat(actual.keySet())
        .as(POLLUTION + " (STM_SEQUENCE key set)")
        .containsExactlyInAnyOrderElementsOf(SEQUENCE_BASELINES.keySet());

    for (Map.Entry<String, Long> entry : SEQUENCE_BASELINES.entrySet()) {
      assertThat(actual.get(entry.getKey()))
          .as(POLLUTION + " (SEQ_COUNT for " + entry.getKey() + ")")
          .isEqualTo(entry.getValue());
    }
  }

  private Map<String, Long> loadSequences() {
    return jdbc
        .query(
            "SELECT SEQ_NAME, SEQ_COUNT FROM STM_SEQUENCE ORDER BY SEQ_NAME",
            (rs, rowNum) -> Map.entry(rs.getString("SEQ_NAME"), rs.getLong("SEQ_COUNT")))
        .stream()
        .collect(
            Collectors.toMap(
                Map.Entry::getKey, Map.Entry::getValue, (a, b) -> a, LinkedHashMap::new));
  }

  /** Oracle returns NUMBER as {@link java.math.BigDecimal}; normalize counts/ids. */
  private long count(String sql) {
    Number value = jdbc.queryForObject(sql, Number.class);
    assertThat(value).as(POLLUTION + " (null count for " + sql + ")").isNotNull();
    return value.longValue();
  }

  private static int asInt(Object value) {
    assertThat(value).as(POLLUTION + " (null numeric column)").isInstanceOf(Number.class);
    return ((Number) value).intValue();
  }
}
