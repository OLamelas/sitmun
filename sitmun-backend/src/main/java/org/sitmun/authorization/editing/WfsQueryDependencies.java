package org.sitmun.authorization.editing;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.sitmun.authorization.editing.WfsFieldQueries.Binding;
import org.sitmun.authorization.editing.WfsFieldQueries.Input;

final class WfsQueryDependencies {
  private WfsQueryDependencies() {}

  /** A topological pass excludes cycles, conflicts, and all bindings downstream of either. */
  static List<Binding> active(Collection<Binding> candidates) {
    Map<Binding, Binding> equivalent = new java.util.LinkedHashMap<>();
    for (Binding binding : candidates) {
      equivalent.putIfAbsent(withoutId(binding), binding);
    }
    var unique = new LinkedHashSet<>(equivalent.values());
    Map<String, List<Binding>> writers = new HashMap<>();
    for (Binding binding : unique) {
      for (var target : binding.result().targets()) {
        if (target.targetField() != null) writers.computeIfAbsent(target.targetField(), key -> new ArrayList<>()).add(binding);
      }
    }

    Set<Binding> active = new HashSet<>();
    var pending = new LinkedHashSet<>(unique);
    pending.removeIf(binding -> binding.result().targets().stream().anyMatch(target ->
        writers.getOrDefault(target.targetField(), List.of()).size() > 1));
    while (pending.removeIf(binding -> activate(binding, writers, active))) {
      // Each pass visits bindings whose writers were activated by predecessors.
    }
    return unique.stream().filter(active::contains).toList();
  }

  static long uniqueCount(Collection<Binding> bindings) {
    return bindings.stream().map(WfsQueryDependencies::withoutId).distinct().count();
  }

  static boolean containsBehavior(Binding binding, Collection<Binding> values) {
    var behavior = withoutId(binding);
    return values.stream().anyMatch(value -> behavior.equals(withoutId(value)));
  }

  private static Binding withoutId(Binding binding) {
    return new Binding("", binding.queryTaskId(), binding.inputs(), binding.trigger(), binding.result());
  }

  private static boolean activate(Binding binding, Map<String, List<Binding>> writers, Set<Binding> active) {
    boolean ready = binding.inputs().stream().map(Input::fromField)
        .allMatch(field -> active.containsAll(writers.getOrDefault(field, List.of())));
    if (ready) active.add(binding);
    return ready;
  }
}
