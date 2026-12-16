package org.sitmun.authorization.editing;

import static org.sitmun.authorization.editing.WfsActionSourceReader.scalar;
import static org.sitmun.authorization.editing.WfsActionSourceReader.value;
import static org.sitmun.domain.DomainConstants.Tasks.PROPERTY_COMMAND;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.sitmun.authorization.client.service.AuthorizationService;
import org.sitmun.authorization.editing.WfsActionJdbcExecutor.Outcome;
import org.sitmun.authorization.editing.WfsFieldQueries.Action;
import org.sitmun.authorization.editing.WfsFieldQueries.Panel;
import org.sitmun.authorization.editing.WfsFieldQueries.Source;
import org.sitmun.authorization.proxy.dto.ConfigProxyRequestDto;
import org.sitmun.authorization.proxy.service.ProxyConfigurationService;
import org.sitmun.authorization.proxy.service.RequestCoordinates;
import org.sitmun.authorization.proxy.sql.BoundSql;
import org.sitmun.authorization.proxy.sql.SqlTaskBinder;
import org.sitmun.domain.cartography.CartographyRepository;
import org.sitmun.domain.role.RoleRepository;
import org.sitmun.domain.task.Task;
import org.sitmun.domain.task.parameter.TaskParameterProcessor;
import org.sitmun.infrastructure.security.core.SecurityConstants;
import org.sitmun.infrastructure.variables.SystemVariableResolver;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Service
@RequiredArgsConstructor
public class WfsActions {
  private static final long LIFETIME_SECONDS = 20 * 60L;
  private static final int MAX_SESSIONS = 256;

  private final AuthorizationService authorization;
  private final CartographyRepository cartographies;
  private final RoleRepository roles;
  private final WfsEditingPolicy editing;
  private final WfsMetadataResolver metadata;
  private final WfsQueryProfile profile;
  private final WfsQueryTaskContract queries;
  private final ProxyConfigurationService proxy;
  private final WfsActionSourceReader reader;
  private final WfsActionJdbcExecutor executor;
  private final WfsSaveReceipts saves;
  private final TaskParameterProcessor parameters;
  private final SystemVariableResolver variables;
  private final ObjectMapper json;

  private final Map<String, Session> sessions = new ConcurrentHashMap<>();
  private final WfsActionAttempts attempts = new WfsActionAttempts();

  public record Scope(String username, int app, int territory, int cartography, String featureId) {}
  public record Item(String key, Map<String, JsonNode> values) {}
  public record Verification(String receipt, String kind) {}
  public record Result(String outcome) {}
  private record Context(List<Panel> panels, WfsSavedFeature feature, Map<Integer, Task> tasks,
      RequestCoordinates coordinates, Map<Integer, String> revisions) {}
  private record Chosen(Panel panel, Action action) {}
  private static final class Session {
    final Scope scope;
    final Instant expires = Instant.now().plusSeconds(LIFETIME_SECONDS);
    final List<Panel> panels;
    final String featureRevision;
    final Map<Integer, String> revisions;
    Session(Scope scope, Context context, String featureRevision) {
      this.scope = scope;
      panels = context.panels();
      this.featureRevision = featureRevision;
      revisions = context.revisions();
    }
  }

  @Transactional(readOnly = true)
  public Verification verify(Scope scope, String receiptToResume) {
    if (saves.uncertain(scope)) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "The WFS save outcome is still uncertain");
    }
    if (receiptToResume != null) {
      var session = session(scope, receiptToResume);
      synchronized (session) {
        revalidate(scope, session);
        return new Verification(receiptToResume, saves.confirmed(scope) ? "saved" : "verifiedState");
      }
    }
    var context = context(scope);
    synchronized (sessions) {
      sessions.values().removeIf(session -> Instant.now().isAfter(session.expires));
      if (sessions.size() >= MAX_SESSIONS) throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS);
      String receipt = UUID.randomUUID().toString();
      sessions.put(receipt, new Session(scope, context, featureRevision(context)));
      return new Verification(receipt, saves.confirmed(scope) ? "saved" : "verifiedState");
    }
  }

  @Transactional(readOnly = true)
  public Result execute(Scope scope, String receipt, int actionId, List<Item> items) {
    var session = session(scope, receipt);
    synchronized (session) {
      var context = revalidate(scope, session);
      Chosen chosen = action(context, actionId);
      Action action = chosen.action();
      var selection = items(action, items);
      var previous = attempts.get(scope, actionId);
      if (previous != null && (previous.outcome() == Outcome.unknown
          || previous.outcome() == Outcome.success && previous.items().equals(selection))) {
        return result(previous.outcome());
      }
      Map<String, JsonNode> rows = selection(context, chosen.panel(), action, selection);
      Map<String, JsonNode> beforeRows = action.reconciliation() == null ? Map.of()
          : rows(context, action.reconciliation()).unique();
      var task = context.tasks().get(actionId);
      var binder = new SqlTaskBinder(variables);
      var declared = parameters.parse(task);
      var statement = (String) task.getProperties().get(PROPERTY_COMMAND);
      List<BoundSql> batch = new ArrayList<>();
      for (var item : selection) {
        var row = rows.get(item.key());
        var bindings = action.parameters().entrySet().stream()
            .collect(Collectors.toMap(Map.Entry::getKey, mapping -> scalar(value(row, mapping.getValue()))));
        batch.add(binder.bindWrite(statement, declared, bindings, context.coordinates()));
      }
      // An unexpected failure after entering the executor conservatively retains unknown.
      synchronized (saves) {
        revalidate(scope, session);
        if (saves.uncertain(scope)) {
          throw new ResponseStatusException(HttpStatus.CONFLICT, "The WFS save outcome is still uncertain");
        }
        if (!attempts.begin(scope, actionId, selection, rows, beforeRows)) {
          previous = attempts.get(scope, actionId);
          return result(previous == null ? Outcome.unknown : previous.outcome());
        }
        Outcome outcome = executor.execute(task.getConnection(), batch);
        attempts.complete(scope, actionId, attempts.get(scope, actionId), outcome);
        return result(outcome);
      }
    }
  }

  @Transactional(readOnly = true)
  public Result reconcile(Scope scope, String receipt, int actionId) {
    var session = session(scope, receipt);
    synchronized (session) {
      var context = revalidate(scope, session);
      var attempt = attempts.get(scope, actionId);
      if (attempt == null) return new Result("unknown");
      if (attempt.outcome() != Outcome.unknown) return result(attempt.outcome());
      Action action = action(context, actionId).action();
      if (action.reconciliation() == null) return new Result("unknown");
      var reconciled = rows(context, action.reconciliation()).unique();
      boolean confirmed = attempt.originalRows().entrySet().stream().allMatch(entry -> {
        var after = reconciled.get(entry.getKey());
        var before = attempt.beforeRows().get(entry.getKey());
        return after != null && action.checks().entrySet().stream().allMatch(check ->
            sameScalar(value(after, check.getKey()), value(entry.getValue(), check.getValue())))
            && (before == null || action.checks().entrySet().stream().anyMatch(check ->
                changed(value(before, check.getKey()), value(after, check.getKey()))));
      });
      // An absent row cannot prove rollback if the original request may still be running.
      if (!confirmed) return new Result("unknown");
      attempts.reconciled(scope, actionId, attempt);
      return new Result("reconciled");
    }
  }

  private Context context(Scope scope) {
    try {
      if (SecurityConstants.PUBLIC_PRINCIPAL.equals(scope.username())) throw denied();
      var allowed = authorization.findTasksByUserApplicationAndTerritory(scope.username(), scope.app(), scope.territory());
      var byId = allowed.stream().collect(Collectors.toMap(Task::getId, task -> task, (first, second) -> first));
      var requestRoles = roles.findRolesByApplicationAndUserAndTerritory(scope.username(), scope.app(), scope.territory());
      var readable = cartographies.findByRolesAndTerritory(requestRoles, scope.territory());
      var layer = readable.stream().filter(c -> Objects.equals(c.getId(), scope.cartography())).findFirst().orElseThrow(WfsActions::denied);
      var destination = editing.destination(layer, allowed, readable, scope.username(), scope.app(), scope.territory())
          .orElseThrow(WfsActions::denied);
      var schema = editing.schema(layer, destination).orElseThrow(WfsActions::denied);
      var policy = WfsAttributePolicy.effective(layer, allowed, schema);
      var config = profile.resolve(layer, allowed, schema, policy, id -> {
        Task task = byId.get(id);
        return task == null ? null : queries.describe(task);
      });
      if (config == null || config.effectivePanels().stream().noneMatch(panel ->
          panel.actions() != null && !panel.actions().isEmpty())) throw denied();
      var feature = WfsSavedFeature.read(metadata, json, layer, destination, schema, scope.featureId());
      var coordinates = proxy.getRequestCoordinates(ConfigProxyRequestDto.builder().appId(scope.app()).terId(scope.territory()).build(),
          scope.username());
      return new Context(config.effectivePanels(), feature, byId, coordinates, revisions(config.effectivePanels(), byId));
    } catch (AccessDeniedException denied) {
      throw denied;
    } catch (Exception failure) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "The WFS context could not be verified");
    }
  }

  private Map<Integer, String> revisions(List<Panel> panels, Map<Integer, Task> tasks) {
    var ids = new java.util.LinkedHashSet<Integer>();
    for (Panel panel : panels) {
      ids.add(panel.left().queryTaskId());
      ids.add(panel.right().queryTaskId());
      if (panel.actions() == null) continue;
      for (Action action : panel.actions()) {
        ids.add(action.taskId());
        if (action.reconciliation() != null) ids.add(action.reconciliation().queryTaskId());
      }
    }
    var revisions = new LinkedHashMap<Integer, String>();
    for (int id : ids) {
      Task task = tasks.get(id);
      var connection = task.getConnection();
      byte[] config = json.writeValueAsBytes(new Object[] {task.getProperties(), connection == null ? null :
          new Object[] {connection.getId(), connection.getDriver(), connection.getUrl(), connection.getUser(), connection.getPassword()}});
      revisions.put(id, hash(config));
    }
    return revisions;
  }

  private static String hash(byte[] data) {
    try {
      return java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(data));
    } catch (java.security.NoSuchAlgorithmException impossible) {
      throw new IllegalStateException(impossible);
    }
  }

  private Session session(Scope scope, String receipt) {
    var session = receipt == null ? null : sessions.get(receipt);
    if (session == null || !session.scope.equals(scope) || Instant.now().isAfter(session.expires)) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "The WFS verification has expired");
    }
    return session;
  }

  private Context revalidate(Scope scope, Session session) {
    var context = context(scope);
    if (!session.featureRevision.equals(featureRevision(context)) || !session.panels.equals(context.panels())
        || !session.revisions.equals(context.revisions())) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "The saved feature or action configuration changed");
    }
    return context;
  }

  private String featureRevision(Context context) {
    return hash(json.writeValueAsBytes(context.feature()));
  }

  private static Chosen action(Context context, int id) {
    return context.panels().stream().filter(panel -> panel.actions() != null)
        .flatMap(panel -> panel.actions().stream().filter(action -> action.taskId() == id)
            .map(action -> new Chosen(panel, action)))
        .findFirst().orElseThrow(WfsActions::denied);
  }

  private static List<Item> items(Action action, List<Item> items) {
    if (items == null || items.isEmpty() || items.size() > action.maxItems() || items.stream().anyMatch(item ->
        item == null || item.key() == null || item.key().isBlank() || item.key().length() > 512 || item.values() == null
            || !item.values().keySet().equals(action.parameters().keySet())
            || item.values().values().stream().anyMatch(value -> scalar(value).length() > 4096))
        || items.stream().map(Item::key).distinct().count() != items.size()) {
      throw new IllegalArgumentException("Invalid batch selection");
    }
    return items.stream().sorted(java.util.Comparator.comparing(Item::key)).toList();
  }

  private Map<String, JsonNode> selection(Context context, Panel panel, Action action, List<Item> selection) {
    WfsActionSourceReader.Rows left = rows(context, panel.left(), false);
    WfsActionSourceReader.Rows right = rows(context, panel.right(), false);
    var origin = "left".equals(action.source()) ? left : right;
    var chosen = new LinkedHashMap<String, JsonNode>();
    for (var item : selection) {
      var row = origin.unique().get(item.key());
      if (row == null || left.ambiguous().contains(item.key()) || right.ambiguous().contains(item.key())
          || action.parameters().entrySet().stream().anyMatch(mapping ->
              !sameScalar(value(row, mapping.getValue()), item.values().get(mapping.getKey())))) {
        throw new ResponseStatusException(HttpStatus.CONFLICT, "The selection no longer matches the authorized source");
      }
      chosen.put(item.key(), row);
    }
    return chosen;
  }

  private WfsActionSourceReader.Rows rows(Context context, Source source) {
    return rows(context, source, true);
  }

  private WfsActionSourceReader.Rows rows(Context context, Source source, boolean requireComplete) {
    try {
      return reader.rows(source, context.tasks().get(source.queryTaskId()), context.feature().inputs(source.inputs()),
          context.coordinates(), requireComplete);
    } catch (Exception failure) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "An action source is not available or complete");
    }
  }

  private static boolean sameScalar(JsonNode a, JsonNode b) {
    if (a == null || b == null || a.isString() != b.isString() || a.isNumber() != b.isNumber() || a.isBoolean() != b.isBoolean()) return false;
    try {
      return a.isNumber() ? a.decimalValue().compareTo(b.decimalValue()) == 0 : scalar(a).equals(scalar(b));
    } catch (IllegalArgumentException invalid) {
      return false;
    }
  }

  static boolean changed(JsonNode before, JsonNode after) {
    return !sameScalar(before, after);
  }

  private static Result result(Outcome outcome) { return new Result(outcome.name()); }
  private static AccessDeniedException denied() { return new AccessDeniedException("WFS action not authorized"); }
}
