package org.sitmun.authorization.editing;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.sitmun.authorization.editing.WfsActionJdbcExecutor.Outcome;
import tools.jackson.databind.JsonNode;

/** Coordinates uncertain action attempts across verification receipts in this backend process. */
final class WfsActionAttempts {
  private static final long LIFETIME_SECONDS = 20 * 60L;
  private static final int MAX_ATTEMPTS = 2048;
  private record Key(WfsActions.Scope scope, int actionId) {}
  record Attempt(List<WfsActions.Item> items, Outcome outcome, Map<String, JsonNode> originalRows,
      Map<String, JsonNode> beforeRows, Instant expires) {}

  private final Map<Key, Attempt> attempts = new ConcurrentHashMap<>();

  Attempt get(WfsActions.Scope scope, int actionId) {
    var key = new Key(scope, actionId);
    var attempt = attempts.get(key);
    if (attempt != null && attempt.outcome() != Outcome.unknown && Instant.now().isAfter(attempt.expires())) {
      attempts.remove(key, attempt);
      return null;
    }
    return attempt;
  }

  boolean begin(WfsActions.Scope scope, int actionId, List<WfsActions.Item> items,
      Map<String, JsonNode> originalRows, Map<String, JsonNode> beforeRows) {
    var key = new Key(scope, actionId);
    synchronized (attempts) {
      Instant now = Instant.now();
      attempts.values().removeIf(attempt -> attempt.outcome() != Outcome.unknown && now.isAfter(attempt.expires()));
      var previous = get(scope, actionId);
      if (previous != null && (previous.outcome() == Outcome.unknown
          || previous.outcome() == Outcome.success && previous.items().equals(items))) return false;
      if (attempts.size() >= MAX_ATTEMPTS) return false;
      attempts.put(key, new Attempt(items, Outcome.unknown, originalRows, beforeRows,
          Instant.MAX));
      return true;
    }
  }

  void complete(WfsActions.Scope scope, int actionId, Attempt attempt, Outcome outcome) {
    attempts.put(new Key(scope, actionId), new Attempt(attempt.items(), outcome,
        attempt.originalRows(), attempt.beforeRows(),
        outcome == Outcome.unknown ? Instant.MAX : Instant.now().plusSeconds(LIFETIME_SECONDS)));
  }

  void reconciled(WfsActions.Scope scope, int actionId, Attempt attempt) {
    attempts.put(new Key(scope, actionId), new Attempt(attempt.items(), Outcome.success,
        attempt.originalRows(), attempt.beforeRows(), Instant.now().plusSeconds(LIFETIME_SECONDS)));
  }
}
