package org.sitmun.domain.log;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.sitmun.test.URIConstants;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.context.support.WithMockUser;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest
@AutoConfigureMockMvc
@DisplayName("The usage log keeps its references to deleted items")
class LogKeepsDeletedReferencesTest {

  private static final int USER_ID = 990001;
  private static final int LOG_ID = 990001;
  private static final int GONE_ID = 990099;

  @Autowired private MockMvc mvc;
  @Autowired private JdbcTemplate jdbc;

  // The pool does not auto-commit, so a bare JdbcTemplate write is rolled back.
  @Autowired private TransactionTemplate tx;

  @AfterEach
  void cleanup() {
    tx.executeWithoutResult(
        status -> {
          jdbc.update("DELETE FROM STM_LOG WHERE LOG_ID IN (?, ?)", LOG_ID, LOG_ID + 1);
          jdbc.update("DELETE FROM STM_USER WHERE USE_ID = ?", USER_ID);
        });
  }

  @Test
  @DisplayName("DELETE a user that has log rows: the user goes and the log row stays")
  @WithMockUser(roles = "ADMIN")
  void deletingALoggedUserKeepsTheLogRow() throws Exception {
    tx.executeWithoutResult(
        status -> {
          jdbc.update(
              "INSERT INTO STM_USER (USE_ID, USE_USER, USE_ADM, USE_BLOCKED)"
                  + " VALUES (?, 'log-keeps-user', ?, ?)",
              USER_ID,
              false,
              false);
          jdbc.update(
              "INSERT INTO STM_LOG (LOG_ID, LOG_TYPE, LOG_USERID) VALUES (?, 'test', ?)",
              LOG_ID,
              USER_ID);
        });

    mvc.perform(delete(URIConstants.USER_URI + "/" + USER_ID)).andExpect(status().isNoContent());

    assertThat(
            jdbc.queryForObject(
                "SELECT COUNT(*) FROM STM_USER WHERE USE_ID = ?", Integer.class, USER_ID))
        .isZero();
    assertThat(
            jdbc.queryForObject(
                "SELECT LOG_USERID FROM STM_LOG WHERE LOG_ID = ?", Integer.class, LOG_ID))
        .isEqualTo(USER_ID);
  }

  @Test
  @DisplayName("GET a log row whose user, application and territory are gone")
  @WithMockUser(roles = "ADMIN")
  void aLogRowWithDeletedReferencesIsReadable() throws Exception {
    tx.executeWithoutResult(
        status ->
            jdbc.update(
                "INSERT INTO STM_LOG (LOG_ID, LOG_TYPE, LOG_USERID, LOG_APPID, LOG_TERID,"
                    + " LOG_TASKID, LOG_GIID) VALUES (?, 'test', ?, ?, ?, ?, ?)",
                LOG_ID + 1,
                GONE_ID,
                GONE_ID,
                GONE_ID,
                GONE_ID,
                GONE_ID));

    mvc.perform(get("/api/logs/" + (LOG_ID + 1)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.type").value("test"));
    mvc.perform(get("/api/logs?size=2000")).andExpect(status().isOk());
  }
}
