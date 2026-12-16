package org.sitmun.domain.task;

import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.function.IntFunction;
import lombok.RequiredArgsConstructor;
import org.sitmun.authorization.editing.WfsAttributePolicy;
import org.sitmun.authorization.editing.WfsActionTaskContract;
import org.sitmun.authorization.editing.WfsEditingPolicy;
import org.sitmun.authorization.editing.WfsFieldQueries;
import org.sitmun.authorization.editing.WfsFieldQueryValidation;
import org.sitmun.authorization.editing.WfsQueryTaskContract;
import org.sitmun.authorization.editing.WfsQueryTaskContract.Query;
import org.sitmun.domain.DomainConstants.Tasks;
import org.sitmun.infrastructure.persistence.type.map.HashMapConverter;
import org.springframework.data.rest.core.RepositoryConstraintViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
@RequiredArgsConstructor
class WfsFieldQueryTaskValidator implements TaskValidator {
  private final JdbcTemplate jdbc;
  private final TaskRepository tasks;
  private final WfsEditingPolicy editing;
  private final WfsFieldQueryValidation validation;
  private final WfsQueryTaskContract queries;
  private final WfsActionTaskContract actions;

  @Override
  public boolean accept(Task task) {
    return getProperties(task).get(WfsFieldQueries.KEY) != null;
  }

  @Override
  public void validate(Task task) {
    var raw = getProperties(task).get(WfsFieldQueries.KEY);
    try {
      var persisted = persisted(task.getId());
      if (Objects.equals(persisted.raw(), raw)) return;
      if (!validation.isVersionTwo(raw)) {
        throw new IllegalArgumentException("New WFS query configurations must use version 2");
      }
      var config = validation.read(raw, task.getId());
      if (isRemoval(config, persisted.raw(), task.getId())) return;
      validateChanges(task, config, persisted);
    } catch (Exception failure) {
      var errors = init(task);
      errors.rejectValue("properties", "wfsFieldQueries.invalid",
          failure instanceof IllegalArgumentException ? failure.getMessage() : "WFS query configuration could not be verified");
      throw new RepositoryConstraintViolationException(errors);
    }
  }

  private void validateChanges(Task task, WfsFieldQueries config, Persisted persisted) throws Exception {
    if (!Tasks.isCartographyEditionTask(task) || !Objects.equals(task.getCartography().getId(), persisted.cartography())) {
      throw new IllegalArgumentException("Save the WFS cartography before configuring queries");
    }
    var schema = editing.describe(task.getCartography());
    if (!validation.compatible(config, persisted.cartography(), schema)) {
      throw new IllegalArgumentException("The WFS query configuration belongs to a different cartography or feature type");
    }
    var before = previousConfig(persisted.raw(), task.getId());
    if (!validation.compatible(before, persisted.cartography(), schema)) before = null;
    var previousBindings = before == null ? List.<WfsFieldQueries.Binding>of() : before.bindings();
    var policy = WfsAttributePolicy.effective(task.getCartography(), List.of(task), schema);
    var cache = new HashMap<Integer, Query>();
    IntFunction<Query> lookup = id -> {
      if (!cache.containsKey(id)) cache.put(id, tasks.findById(id).map(queries::describe).orElse(null));
      return cache.get(id);
    };
    for (var binding : config.bindings()) {
      if (!previousBindings.contains(binding)) validation.binding(binding, schema, policy, lookup);
    }
    validation.dependencies(config.bindings());
    List<WfsFieldQueries.Panel> previousPanels = before == null ? List.of() : before.effectivePanels();
    HashSet<Integer> actionIds = new HashSet<>();
    for (WfsFieldQueries.Panel panel : config.effectivePanels()) {
      boolean changed = !previousPanels.contains(panel);
      if (changed) validation.panel(panel, schema, policy, lookup);
      List<WfsFieldQueries.Action> configuredActions = panel.actions();
      if (configuredActions != null) {
        if (configuredActions.size() > 8 || configuredActions.stream().anyMatch(Objects::isNull)
            || configuredActions.stream().anyMatch(action -> !actionIds.add(action.taskId()))) {
          throw new IllegalArgumentException("Each batch action must reference a distinct write task");
        }
        if (changed) {
          for (WfsFieldQueries.Action action : configuredActions) {
            validation.action(panel, action, schema, policy, lookup, id -> tasks.findById(id).map(actions::describe).orElse(null));
          }
        }
      }
    }
  }

  private boolean isRemoval(WfsFieldQueries config, Object rawBefore, Integer editingTaskId) {
    var before = previousConfig(rawBefore, editingTaskId);
    return before != null && before.cartographyId() == config.cartographyId()
        && before.featureType().equals(config.featureType())
        && new HashSet<>(config.bindings()).size() == config.bindings().size()
        && before.bindings().containsAll(config.bindings())
        && new HashSet<>(config.effectivePanels()).size() == config.effectivePanels().size()
        && before.effectivePanels().containsAll(config.effectivePanels());
  }

  private WfsFieldQueries previousConfig(Object raw, Integer editingTaskId) {
    try {
      return validation.read(raw, editingTaskId);
    } catch (RuntimeException invalid) {
      return null;
    }
  }

  private Persisted persisted(Integer id) {
    if (id == null) return new Persisted(null, null);
    return jdbc.query("SELECT TAS_GIID, TAS_PARAMS FROM STM_TASK WHERE TAS_ID = ?", (rs, row) -> {
      var properties = new HashMapConverter().convertToEntityAttribute(rs.getString(2));
      return new Persisted(rs.getObject(1, Integer.class), properties == null ? null : properties.get(WfsFieldQueries.KEY));
    }, id).stream().findFirst().orElseGet(() -> new Persisted(null, null));
  }

  private record Persisted(Integer cartography, Object raw) {}
}
