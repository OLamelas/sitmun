package org.sitmun.authorization.editing;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.sitmun.authorization.editing.WfsActionJdbcExecutor.Outcome;

class WfsActionAttemptsTest {
  @Test
  void uncertainAttemptIsSharedAcrossVerificationReceiptsAndCannotBeReplayed() {
    var attempts = new WfsActionAttempts();
    var scope = new WfsActions.Scope("alice", 1, 2, 3, "address.8");
    var items = List.of(new WfsActions.Item("0012", Map.of()));

    assertThat(attempts.begin(scope, 9, items, Map.of(), Map.of())).isTrue();
    // The operation key is the authorized feature and action, not the verification receipt.
    assertThat(attempts.begin(scope, 9, items, Map.of(), Map.of())).isFalse();
    assertThat(attempts.get(scope, 9).outcome()).isEqualTo(Outcome.unknown);

    var pending = attempts.get(scope, 9);
    attempts.complete(scope, 9, pending, Outcome.success);
    assertThat(attempts.begin(scope, 9, items, Map.of(), Map.of())).isFalse();
  }

  @Test
  void reconciliationRequiresAChangeFromThePreAttemptValue() throws Exception {
    var json = tools.jackson.databind.json.JsonMapper.builder().build();
    var expected = json.readTree("\"same\"");
    var previous = json.readTree("\"old\"");
    var sameNumber = json.readTree("1");
    var equivalentNumber = json.readTree("1.0");

    assertThat(WfsActions.changed(expected, expected)).isFalse();
    assertThat(WfsActions.changed(sameNumber, equivalentNumber)).isFalse();
    assertThat(WfsActions.changed(previous, expected)).isTrue();
    assertThat(WfsActions.changed(null, expected)).isTrue();
  }
}
