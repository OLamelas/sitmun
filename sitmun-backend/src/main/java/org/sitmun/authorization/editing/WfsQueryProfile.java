package org.sitmun.authorization.editing;

import static org.sitmun.domain.DomainConstants.Tasks.*;

import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.IntFunction;
import lombok.RequiredArgsConstructor;
import org.sitmun.authorization.client.dto.TaskDto;
import org.sitmun.domain.cartography.Cartography;
import org.sitmun.domain.cartography.CartographyBlockPolicy;
import org.sitmun.domain.service.ServiceBlockPolicy;
import org.sitmun.domain.task.Task;
import org.springframework.stereotype.Component;

@Component
@RequiredArgsConstructor
public class WfsQueryProfile {
  private final WfsQueryTaskContract queries;
  private final WfsFieldQueryValidation validation;
  private final WfsActionTaskContract actionTasks;

  public List<String> possibleConflicts(Collection<Task> tasks, Integer cartography, String featureType) {
    var candidates = new LinkedHashSet<WfsFieldQueries.Binding>();
    for (Task task : tasks) {
      if (!isCartographyEditionTask(task)) continue;
      var config = read(task);
      if (config == null || !Objects.equals(cartography, config.cartographyId()) || !featureType.equals(config.featureType())) continue;
      config.bindings().stream().filter(binding -> binding != null && binding.field() != null && binding.result() != null
          && binding.inputs() != null && binding.inputs().stream().noneMatch(Objects::isNull)).forEach(candidates::add);
    }
    var active = WfsQueryDependencies.active(candidates);
    return candidates.stream().filter(binding -> !active.contains(binding)).map(WfsFieldQueries.Binding::field).distinct().toList();
  }

  public WfsFieldQueries publish(Cartography layer, Collection<Task> tasks, Map<String, TaskDto> published,
      WfsAttributeSchema schema, WfsAttributePolicy policy) {
    var config = resolve(layer, tasks, schema, policy, id -> authorizedQuery(tasks, published, id));
    if (config == null || config.panel() == null || config.panel().actions() == null) return config;
    return new WfsFieldQueries(config.version(), config.cartographyId(), config.featureType(), config.bindings(),
        config.panel().withActions(config.panel().actions().stream().map(WfsFieldQueries.Action::viewerDescriptor).toList()));
  }

  WfsFieldQueries resolve(Cartography layer, Collection<Task> tasks, WfsAttributeSchema schema, WfsAttributePolicy policy,
      IntFunction<WfsQueryTaskContract.Query> lookup) {
    var bindings = new LinkedHashSet<WfsFieldQueries.Binding>();
    var panels = new LinkedHashSet<WfsFieldQueries.Panel>();
    for (var task : tasks) {
      if (!isCartographyEditionTask(task) || !Objects.equals(task.getCartography().getId(), layer.getId())
          || !CartographyBlockPolicy.isNotDirectlyBlocked(task.getCartography())
          || !ServiceBlockPolicy.isAccessibleInClientProfile(task.getCartography().getService())) continue;
      var config = read(task);
      if (!validation.compatible(config, layer.getId(), schema)) continue;
      for (var binding : config.bindings()) {
        if (valid(() -> validation.binding(binding, schema, policy, lookup))) bindings.add(binding);
      }
      if (config.panel() != null && valid(() -> validation.panel(config.panel(), schema, policy, lookup))) {
        panels.add(config.panel());
      }
    }
    var active = WfsQueryDependencies.active(bindings);
    var disabledTargets = bindings.stream().filter(b -> !active.contains(b))
        .map(b -> b.result().targetField()).filter(Objects::nonNull).toList();
    var panel = panels.size() == 1 ? panels.iterator().next() : null;
    if (panel != null && List.of(panel.left(), panel.right()).stream().flatMap(s -> s.inputs().stream())
        .anyMatch(i -> i.fromField() != null && disabledTargets.contains(i.fromField()))) panel = null;
    if (panel != null && panel.actions() != null) {
      var activeActions = panel.actions().stream().filter(action -> valid(() -> validation.action(action, schema, policy,
          lookup, id -> tasks.stream().filter(t -> Objects.equals(t.getId(), id))
              .findFirst().map(actionTasks::describe).orElse(null)))).toList();
      // Only publish actions whose authorization and reconciliation can be evaluated in this profile.
      panel = panel.withActions(activeActions);
    }
    return active.isEmpty() && panel == null ? null : new WfsFieldQueries(1, layer.getId(), schema.featureType(), active, panel);
  }

  private WfsQueryTaskContract.Query authorizedQuery(Collection<Task> tasks, Map<String, TaskDto> published, int id) {
    TaskDto dto = published.get(TASK_PROFILE_ID_PREFIX + id);
    if (dto == null || dto.getWfsReadUrl() == null) return null;
    return tasks.stream().filter(task -> Objects.equals(task.getId(), id)).findFirst().map(queries::describe).orElse(null);
  }

  private WfsFieldQueries read(Task task) {
    try {
      return task.getProperties() == null ? null : validation.read(task.getProperties().get(WfsFieldQueries.KEY));
    } catch (RuntimeException invalid) {
      return null;
    }
  }

  private static boolean valid(Runnable rule) {
    try {
      rule.run();
      return true;
    } catch (IllegalArgumentException invalid) {
      return false;
    }
  }
}
