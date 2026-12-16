package org.sitmun.authorization.editing;

import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.IntFunction;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.sitmun.authorization.editing.WfsFieldQueries.*;
import org.sitmun.authorization.editing.WfsQueryTaskContract.Query;
import org.springframework.stereotype.Component;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.json.JsonMapper;

@Component
public class WfsFieldQueryValidation {
  private static final JsonMapper MAPPER = JsonMapper.builder()
      .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
      .disable(DeserializationFeature.ACCEPT_FLOAT_AS_INT)
      .build();
  private static final Set<String> UNSAFE_KEYS = Set.of("__proto__", "prototype", "constructor");

  public WfsFieldQueries read(Object raw) {
    if (raw == null) return null;
    var config = MAPPER.convertValue(raw, WfsFieldQueries.class);
    require(config.version() == 1 && config.cartographyId() > 0 && text(config.featureType())
        && config.bindings() != null && config.bindings().size() <= 128
        && (config.panels() == null || config.panels().size() <= 16), "Invalid WFS query configuration");
    return config;
  }

  public boolean compatible(WfsFieldQueries config, Integer cartographyId, WfsAttributeSchema schema) {
    return config != null && Objects.equals(cartographyId, config.cartographyId())
        && schema != null && schema.featureType().equals(config.featureType());
  }

  public void dependencies(List<Binding> bindings) {
    require(bindings.stream().allMatch(binding -> binding != null && binding.result() != null && binding.inputs() != null)
        && WfsQueryDependencies.active(bindings).size() == bindings.size(),
        "Query bindings cannot share a row or destination or form a dependency cycle");
  }

  public void binding(Binding binding, WfsAttributeSchema schema, WfsAttributePolicy policy,
      IntFunction<Query> queries) {
    require(binding != null, "Missing field binding");
    require(field(schema, policy, binding.field()), "The query row must be a verified visible scalar field");
    var query = queries.apply(binding.queryTaskId());
    inputs(binding.inputs(), schema, policy, query, true);
    trigger(binding);
    result(binding.result(), schema, policy, query);
  }

  public void panel(Panel panel, WfsAttributeSchema schema, WfsAttributePolicy policy, IntFunction<Query> queries) {
    require(panel != null && text(panel.title()), "The comparison panel requires a title");
    source(panel.left(), schema, policy, queries);
    source(panel.right(), schema, policy, queries);
    panelTrigger(panel);
  }

  public void action(Panel panel, Action action, WfsAttributeSchema schema, WfsAttributePolicy policy, IntFunction<Query> queries,
      IntFunction<WfsActionTaskContract.ActionTask> actions) {
    require(action != null && text(action.label()) && action.source() != null
        && Set.of("left", "right").contains(action.source()) && bounded(action.maxItems(), 1, 100),
        "Invalid batch action");
    var task = actions.apply(action.taskId());
    require(task != null && action.parameters() != null && !action.parameters().isEmpty()
        && action.parameters().entrySet().stream().allMatch(entry ->
            task.parameters().stream().anyMatch(p -> p.name().equals(entry.getKey())) && keyPath(entry.getValue()))
        && task.parameters().stream().allMatch(p -> !p.required() || action.parameters().containsKey(p.name())),
        "Map every required batch parameter to a source column");
    if (action.reconciliation() == null) {
      require(action.checks() == null || action.checks().isEmpty(), "Reconciliation checks require a source");
      return;
    }
    source(action.reconciliation(), schema, policy, queries);
    completeSource(action.reconciliation(), queries);
    require(action.checks() != null && !action.checks().isEmpty() && action.checks().size() <= 32
        && action.checks().entrySet().stream().allMatch(entry -> keyPath(entry.getKey()) && keyPath(entry.getValue())),
        "Configure reconciliation comparisons");
  }

  private static void completeSource(Source source, IntFunction<Query> queries) {
    Query query = queries.apply(source.queryTaskId());
    require(query != null && ("SQL".equals(query.scope()) || path(source.countPath(), false)),
        "API sources used in batch actions require a total row count path");
  }

  private static void panelTrigger(Panel panel) {
    Trigger trigger = panel.trigger() == null
        ? new Trigger("manual", null, null, null, null) : panel.trigger();
    require(trigger.mode() != null, "Choose a panel trigger");
    List<String> watch = trigger.watchFields() == null ? List.of() : trigger.watchFields();
    boolean geometry = Boolean.TRUE.equals(trigger.watchGeometry());
    List<Input> inputs = Stream.of(panel.left(), panel.right())
        .flatMap(source -> source.inputs().stream()).toList();
    switch (trigger.mode()) {
      case "manual", "onOpen" -> require(watch.isEmpty() && !geometry, "Invalid panel trigger dependencies");
      case "onDependencyChange" -> require((!watch.isEmpty() || geometry)
          && watch.stream().allMatch(field -> field != null
              && inputs.stream().anyMatch(input -> field.equals(input.fromField())))
          && (!geometry || inputs.stream().anyMatch(input -> input.coordinate() != null)),
          "Watch at least one panel input or the point geometry");
      default -> throw new IllegalArgumentException("Unknown panel trigger");
    }
  }

  private void source(Source source, WfsAttributeSchema schema, WfsAttributePolicy policy, IntFunction<Query> queries) {
    require(source != null && text(source.label()) && keyPath(source.keyPath()), "Invalid comparison source");
    var query = queries.apply(source.queryTaskId());
    inputs(source.inputs(), schema, policy, query, false);
    require(itemsPath(source.itemsPath(), query), "Invalid comparison list path");
    require(source.countPath() == null || path(source.countPath(), false), "Invalid comparison count path");
    require(source.columns() != null && !source.columns().isEmpty() && source.columns().size() <= 12
        && source.columns().stream().allMatch(c -> c != null && text(c.label()) && keyPath(c.path())),
        "Invalid comparison columns");
  }

  private void inputs(List<Input> inputs, WfsAttributeSchema schema, WfsAttributePolicy policy,
      Query query, boolean allowSearch) {
    require(query != null, "The selected task is not an eligible read query");
    require(inputs != null && inputs.size() <= 32, "Invalid query input mappings");
    Map<String, WfsQueryTaskContract.Parameter> parameters = query.parameters().stream()
        .collect(Collectors.toMap(WfsQueryTaskContract.Parameter::name, parameter -> parameter));
    var names = new HashSet<String>();
    for (Input input : inputs) {
      require(input != null && input.parameter() != null && names.add(input.parameter())
          && parameters.containsKey(input.parameter()), "Unknown, duplicate or server-only query parameter");
      inputSource(input, schema, policy, allowSearch);
    }
    require(query.parameters().stream().noneMatch(p -> p.required() && !names.contains(p.name())),
        "Map every required query parameter");
  }

  private static void inputSource(Input input, WfsAttributeSchema schema, WfsAttributePolicy policy, boolean allowSearch) {
    boolean search = Boolean.TRUE.equals(input.fromSearch());
    boolean coordinate = input.coordinate() != null;
    require((search ? 1 : 0) + (coordinate ? 1 : 0) + (input.fromField() != null ? 1 : 0) == 1,
        "Choose one source for each query parameter");
    if (search) require(allowSearch, "Temporary search is only available on field bindings");
    else if (coordinate) {
      var geometries = schema.attributes().stream().filter(WfsAttributeSchema.Attribute::geometry).toList();
      require(Set.of("x", "y", "crs").contains(input.coordinate()) && input.crs() != null
          && input.crs().matches("EPSG:[1-9][0-9]{0,6}") && geometries.size() == 1
          && geometries.get(0).type().endsWith("}PointPropertyType"), "Point coordinates require a verified point and EPSG CRS");
    } else require(field(schema, policy, input.fromField()), "Query inputs must be verified visible scalar fields");
  }

  private static void trigger(Binding binding) {
    Trigger trigger = binding.trigger();
    require(trigger != null && trigger.mode() != null, "Choose a query trigger");
    var watch = trigger.watchFields() == null ? List.<String>of() : trigger.watchFields();
    boolean search = binding.inputs().stream().anyMatch(i -> Boolean.TRUE.equals(i.fromSearch()));
    boolean geometry = Boolean.TRUE.equals(trigger.watchGeometry());
    switch (trigger.mode()) {
      case "manual", "onOpen" -> require(watch.isEmpty() && !geometry
          && (!search || "manual".equals(trigger.mode())), "Invalid trigger dependencies");
      case "onDependencyChange" -> require(!search && (!watch.isEmpty() || geometry)
          && watch.stream().allMatch(field -> field != null
              && binding.inputs().stream().anyMatch(i -> field.equals(i.fromField())))
          && (!geometry || binding.inputs().stream().anyMatch(i -> i.coordinate() != null)),
          "Watch at least one mapped field or the point geometry");
      case "debounce" -> require(search && watch.isEmpty() && !geometry && bounded(trigger.minLength(), 1, 128)
          && bounded(trigger.delayMs(), 100, 5000), "Automatic search requires a minimum length and a pause");
      default -> throw new IllegalArgumentException("Unknown query trigger");
    }
  }

  private static void result(Result result, WfsAttributeSchema schema, WfsAttributePolicy policy, Query query) {
    require(result != null && result.mode() != null && itemsPath(result.itemsPath(), query), "Invalid query result path");
    switch (result.mode()) {
      case "show" -> require(result.targetField() == null && result.displayPaths() != null
          && !result.displayPaths().isEmpty() && result.displayPaths().size() <= 12
          && result.displayPaths().stream().allMatch(p -> path(p, false)), "Choose the result fields to show");
      case "select", "fill" -> {
        require(field(schema, policy, result.targetField()) && policy != null
            && policy.editableAttributes().contains(result.targetField())
            && !policy.generatedAttributes().contains(result.targetField())
            && schema.attributes().stream().noneMatch(a -> a.expandedName().equals(result.targetField()) && a.generated()),
            "The destination must be verified, editable and not generated");
        require(path(result.valuePath(), false), "Choose a result value path");
        require("select".equals(result.mode())
                ? path(result.labelPath(), false)
                : Set.of("SQL", "API").contains(query.scope()),
            "Fill requires a complete unique SQL row or an explicit single-object API result");
      }
      default -> throw new IllegalArgumentException("Unknown query result mode");
    }
  }

  private static boolean itemsPath(String path, Query query) {
    return path(path, true) && (!"SQL".equals(query.scope()) || path.isEmpty());
  }

  private static boolean field(WfsAttributeSchema schema, WfsAttributePolicy policy, String identity) {
    return identity != null && (policy == null || !policy.hiddenAttributes().contains(identity))
        && schema.attributes().stream().anyMatch(a -> a.expandedName().equals(identity) && !a.geometry()
            && a.scalarType() != null);
  }

  private static boolean path(String path, boolean root) {
    if (path == null) return false;
    if (path.isEmpty()) return root;
    if (path.length() > 256 || path.contains("/")) return false;
    return java.util.Arrays.stream(path.split("\\.", -1)).allMatch(part ->
        !part.isBlank() && !UNSAFE_KEYS.contains(part));
  }

  private static boolean keyPath(String path) {
    if (path == null || path.isEmpty() || path.length() > 256 || path.contains("/")) return false;
    if (!path.contains("{") && !path.contains("}")) return path(path, false);
    boolean placeholder = false;
    int index = 0;
    while (index < path.length()) {
      char current = path.charAt(index);
      if (current == '{') {
        int close = path.indexOf('}', index + 1);
        if (close < 0 || path.indexOf('{', index + 1) >= 0 && path.indexOf('{', index + 1) < close) {
          return false;
        }
        if (!path(path.substring(index + 1, close), false)) return false;
        placeholder = true;
        index = close + 1;
      } else if (current == '}') {
        return false;
      } else {
        index++;
      }
    }
    return placeholder;
  }

  private static boolean text(String value) {
    return value != null && !value.isBlank() && value.length() <= 256;
  }

  private static boolean bounded(Integer value, int min, int max) {
    return value != null && value >= min && value <= max;
  }

  private static void require(boolean condition, String issue) {
    if (!condition) throw new IllegalArgumentException(issue);
  }
}
