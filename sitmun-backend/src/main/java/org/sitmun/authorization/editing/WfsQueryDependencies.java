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
    var unique = new LinkedHashSet<>(candidates);
    Map<String, List<Binding>> rows = new HashMap<>();
    Map<String, List<Binding>> writers = new HashMap<>();
    for (Binding binding : unique) {
      rows.computeIfAbsent(binding.field(), key -> new ArrayList<>()).add(binding);
      String target = binding.result().targetField();
      if (target != null) writers.computeIfAbsent(target, key -> new ArrayList<>()).add(binding);
    }

    Set<Binding> active = new HashSet<>();
    var pending = new LinkedHashSet<>(unique);
    pending.removeIf(binding -> rows.get(binding.field()).size() > 1
        || writers.getOrDefault(binding.result().targetField(), List.of()).size() > 1);
    while (pending.removeIf(binding -> activate(binding, writers, active))) {
      // Each pass visits bindings whose writers were activated by predecessors.
    }
    return unique.stream().filter(active::contains).toList();
  }

  private static boolean activate(Binding binding, Map<String, List<Binding>> writers, Set<Binding> active) {
    boolean ready = binding.inputs().stream().map(Input::fromField)
        .allMatch(field -> active.containsAll(writers.getOrDefault(field, List.of())));
    if (ready) active.add(binding);
    return ready;
  }
}
