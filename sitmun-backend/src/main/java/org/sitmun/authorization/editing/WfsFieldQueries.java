package org.sitmun.authorization.editing;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;
import java.util.Map;

/** Declarative, versioned task property. No execution URLs or credentials belong here. */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record WfsFieldQueries(
    int version, int cartographyId, String featureType, List<Binding> bindings,
    List<Panel> panels, Panel panel) {
  public static final String KEY = "wfsFieldQueries";

  /** New configurations store panels; the single panel is read only for backwards compatibility. */
  public List<Panel> effectivePanels() {
    return panels != null ? panels : panel == null ? List.of() : List.of(panel);
  }

  public WfsFieldQueries withPanels(List<Panel> value) {
    return new WfsFieldQueries(version, cartographyId, featureType, bindings, value, null);
  }

  @JsonInclude(JsonInclude.Include.NON_NULL)
  public record Binding(String field, int queryTaskId, List<Input> inputs, Trigger trigger, Result result) {}

  @JsonInclude(JsonInclude.Include.NON_NULL)
  public record Input(String parameter, String fromField, Boolean fromSearch, String coordinate, String crs) {}

  @JsonInclude(JsonInclude.Include.NON_NULL)
  public record Trigger(String mode, List<String> watchFields, Boolean watchGeometry,
      Integer minLength, Integer delayMs) {}

  @JsonInclude(JsonInclude.Include.NON_NULL)
  public record Result(String mode, String itemsPath, String valuePath, String labelPath,
      String targetField, List<String> displayPaths) {}

  @JsonInclude(JsonInclude.Include.NON_NULL)
  public record Panel(String title, Trigger trigger, Source left, Source right, List<Action> actions) {
    public Panel withActions(List<Action> value) { return new Panel(title, trigger, left, right, value); }
  }

  @JsonInclude(JsonInclude.Include.NON_NULL)
  public record Action(String label, int taskId, String source, int maxItems,
      Map<String, String> parameters, Source reconciliation, Map<String, String> checks) {
    public Action viewerDescriptor() { return new Action(label, taskId, source, maxItems, parameters, null, null); }
  }

  @JsonInclude(JsonInclude.Include.NON_NULL)
  public record Source(String label, int queryTaskId, List<Input> inputs, String itemsPath,
      String keyPath, List<Column> columns, String countPath) {
    public Source(String label, int queryTaskId, List<Input> inputs, String itemsPath,
        String keyPath, List<Column> columns) {
      this(label, queryTaskId, inputs, itemsPath, keyPath, columns, null);
    }
  }

  public record Column(String label, String path) {}
}
