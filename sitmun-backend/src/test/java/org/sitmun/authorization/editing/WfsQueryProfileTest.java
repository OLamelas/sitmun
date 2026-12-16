package org.sitmun.authorization.editing;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.sitmun.authorization.client.dto.TaskDto;
import org.sitmun.authorization.editing.WfsFieldQueries.Binding;
import org.sitmun.authorization.editing.WfsFieldQueries.Input;
import org.sitmun.authorization.editing.WfsFieldQueries.Result;
import org.sitmun.authorization.editing.WfsFieldQueries.Trigger;
import org.sitmun.domain.cartography.Cartography;
import org.sitmun.domain.service.Service;
import org.sitmun.domain.task.Task;
import org.sitmun.domain.task.type.TaskType;
import tools.jackson.databind.json.JsonMapper;

class WfsQueryProfileTest {
  private final WfsQueryTaskContract queries = mock(WfsQueryTaskContract.class);
  private final WfsActionTaskContract actionTasks = mock(WfsActionTaskContract.class);
  private final WfsQueryProfile profile = new WfsQueryProfile(queries, new WfsFieldQueryValidation(), actionTasks);
  private final Cartography layer = Cartography.builder().id(38).blocked(false)
      .service(Service.builder().id(5).type("WFS").blocked(false).build()).build();
  private final WfsAttributeSchema schema = new WfsAttributeSchema("{urn:address}address", List.of(
      new WfsAttributeSchema.Attribute("street", "", "{http://www.w3.org/2001/XMLSchema}string", false),
      new WfsAttributeSchema.Attribute("portal", "", "{http://www.w3.org/2001/XMLSchema}string", false),
      new WfsAttributeSchema.Attribute("name", "", "{http://www.w3.org/2001/XMLSchema}string", false)));
  private final Binding binding = new Binding("portal-query", 72, List.of(new Input("street", "{}street", null, null, null)),
      new Trigger("onDependencyChange", List.of("{}street"), null, null, null),
      new Result("select", "", "name", List.of(new WfsFieldQueries.Target("{}portal", "id"),
          new WfsFieldQueries.Target("{}name", "address.name"))));

  @Test
  void onlyPublishesABindingIfBothTheQueryAndDestinationAreAuthorized() {
    var query = Task.builder().id(72).build();
    var both = List.of(edition(1, binding), query);
    var canEdit = new WfsAttributePolicy(2, schema.featureType(), Set.of("{}portal", "{}name"), Set.of(), Set.of());
    var noEdit = new WfsAttributePolicy(2, schema.featureType(), Set.of(), Set.of(), Set.of());
    var published = Map.of("task/72", TaskDto.builder().id("task/72").wfsReadUrl("/proxy/1/2/WFS-SQL/72").build());
    when(queries.describe(query)).thenReturn(contract());

    assertThat(profile.publish(layer, both, Map.of(), schema, canEdit)).isNull();
    assertThat(profile.publish(layer, both, published, schema, noEdit)).isNull();
    assertThat(profile.publish(layer, both, published, schema, canEdit).bindings()).containsExactly(binding);
    var partial = new WfsAttributePolicy(2, schema.featureType(), Set.of("{}portal"), Set.of(), Set.of());
    assertThat(profile.publish(layer, both, published, schema, partial)).isNull();
  }

  @Test
  void publishesSqlFillWhenTheDestinationAndReadQueryAreAuthorized() {
    var fill = new Binding("portal-fill", 72, List.of(new Input("street", "{}street", null, null, null)),
        new Trigger("manual", List.of(), null, null, null),
        new Result("fill", "", null, List.of(new WfsFieldQueries.Target("{}portal", "id"))));
    var query = Task.builder().id(72).build();
    var canEdit = new WfsAttributePolicy(2, schema.featureType(), Set.of("{}portal", "{}name"), Set.of(), Set.of());
    when(queries.describe(query)).thenReturn(contract());

    var published = profile.publish(layer, List.of(edition(1, fill), query),
        Map.of("task/72", TaskDto.builder().id("task/72").wfsReadUrl("/proxy/1/2/WFS-SQL/72").build()),
        schema, canEdit);

    assertThat(published.bindings()).containsExactly(fill);
  }

  @Test
  void publishesMapSelectionWithAValidatedGeometryRouteAndSourceCrs() {
    var map = new Binding("portal-map", 72, List.of(new Input("street", "{}street", null, null, null)),
        new Trigger("manual", List.of(), null, null, null),
        new Result("map", "", "label", List.of(new WfsFieldQueries.Target("{}portal", "code"),
            new WfsFieldQueries.Target("{}name", "name")), "geometry", "EPSG:4326"));
    var query = Task.builder().id(72).build();
    var policy = new WfsAttributePolicy(2, schema.featureType(), Set.of("{}portal", "{}name"), Set.of(), Set.of());
    when(queries.describe(query)).thenReturn(contract());

    var published = profile.publish(layer, List.of(edition(1, map), query),
        Map.of("task/72", TaskDto.builder().id("task/72").wfsReadUrl("/proxy/1/2/WFS-SQL/72").build()),
        schema, policy);

    assertThat(published.bindings()).containsExactly(map);
  }

  @Test
  void readsLegacyChooseAndFillAsSingleTargetVersionTwoAndOmitsShow() {
    var validation = new WfsFieldQueryValidation();
    var legacy = Map.of("version", 1, "cartographyId", layer.getId(), "featureType", schema.featureType(),
        "bindings", List.of(Map.of("field", "{}portal", "queryTaskId", 72, "inputs", List.of(),
            "trigger", Map.of("mode", "manual"), "result", Map.of("mode", "select", "itemsPath", "",
                "valuePath", "id", "labelPath", "name", "targetField", "{}portal")),
            Map.of("field", "{}name", "queryTaskId", 72, "inputs", List.of(),
                "trigger", Map.of("mode", "manual"), "result", Map.of("mode", "show", "itemsPath", "",
                    "displayPaths", List.of("name")))));
    var first = validation.read(legacy, 14);
    var second = validation.read(legacy, 14);
    assertThat(first.version()).isEqualTo(2);
    assertThat(first.bindings()).hasSize(1);
    assertThat(first.bindings().get(0).id()).isEqualTo(second.bindings().get(0).id());
    assertThat(first.bindings().get(0).result().targets())
        .containsExactly(new WfsFieldQueries.Target("{}portal", "id"));
  }

  @Test
  void publishesEveryConfiguredComparisonPanel() {
    var query = Task.builder().id(72).build();
    var canEdit = new WfsAttributePolicy(2, schema.featureType(), Set.of("{}portal"), Set.of(), Set.of());
    when(queries.describe(query)).thenReturn(contract());

    var published = profile.publish(layer, List.of(edition(1, List.of(panel("First"), panel("Second"))), query),
        Map.of("task/72", TaskDto.builder().id("task/72").wfsReadUrl("/proxy/1/2/WFS-SQL/72").build()),
        schema, canEdit);

    assertThat(published.effectivePanels()).extracting(WfsFieldQueries.Panel::title)
        .containsExactly("First", "Second");
  }

  @Test
  void publishesAnInsertWithoutReconciliationWhenTheApiHasATotalCount() {
    var api = Task.builder().id(71).build();
    var sql = Task.builder().id(72).build();
    var insert = Task.builder().id(73).build();
    var rc = "{rc.pc1}{rc.pc2}{rc.car}{rc.cc1}{rc.cc2}";
    var source = new WfsFieldQueries.Source("Cadastre", 71, List.of(), "lrcdnp.rcdnp", rc,
        List.of(new WfsFieldQueries.Column("RC", rc)), "control.cudnp");
    var action = new WfsFieldQueries.Action("Insert", 73, "left", 50,
        Map.of("RC", rc, "TP", "debi.luso", "SF", "debi.sfc"), null, null);
    var panel = new WfsFieldQueries.Panel("Habitatges", null, source, panel("SQL").right(), List.of(action));
    when(queries.describe(api)).thenReturn(new WfsQueryTaskContract.Query(71, "Cadastre", "API", List.of()));
    when(queries.describe(sql)).thenReturn(contract());
    when(actionTasks.describe(insert)).thenReturn(new WfsActionTaskContract.ActionTask(73, "Insert", List.of(
        new WfsQueryTaskContract.Parameter("RC", true, "string"),
        new WfsQueryTaskContract.Parameter("TP", true, "string"),
        new WfsQueryTaskContract.Parameter("SF", true, "integer"))));

    var published = profile.publish(layer, List.of(edition(1, List.of(panel)), api, sql, insert),
        Map.of("task/71", TaskDto.builder().wfsReadUrl("/proxy/1/2/WFS-API/71").build(),
            "task/72", TaskDto.builder().wfsReadUrl("/proxy/1/2/WFS-SQL/72").build()), schema, null);

    assertThat(published.effectivePanels()).singleElement().isEqualTo(panel);
  }

  @Test
  void acceptsCompositeKeysAndRejectsSlashSeparatedPaths() {
    var query = Task.builder().id(72).build();
    var canEdit = new WfsAttributePolicy(2, schema.featureType(), Set.of("{}portal"), Set.of(), Set.of());
    when(queries.describe(query)).thenReturn(contract());
    var valid = panelWithKey("Valid", "{rc.pc1}{rc.pc2}{rc.car}");
    var slash = new WfsFieldQueries.Source("Source", 72,
        List.of(new Input("street", "{}street", null, null, null)), "", "rc/car",
        List.of(new WfsFieldQueries.Column("ID", "id")));
    var invalidPanel = new WfsFieldQueries.Panel("Slash", new Trigger("manual", List.of(), null, null, null),
        slash, slash, null);

    var published = profile.publish(layer, List.of(edition(1, List.of(valid, invalidPanel)), query),
        Map.of("task/72", TaskDto.builder().id("task/72").wfsReadUrl("/proxy/1/2/WFS-SQL/72").build()),
        schema, canEdit);

    assertThat(published.effectivePanels()).extracting(WfsFieldQueries.Panel::title).containsExactly("Valid");
  }

  @Test
  void keepsReadingTheLegacySinglePanelConfiguration() {
    var query = Task.builder().id(72).build();
    var canEdit = new WfsAttributePolicy(2, schema.featureType(), Set.of("{}portal"), Set.of(), Set.of());
    when(queries.describe(query)).thenReturn(contract());
    var config = new WfsFieldQueries(1, layer.getId(), schema.featureType(), List.of(), null, panel("Legacy"));
    var raw = JsonMapper.builder().build().convertValue(config, Map.class);
    var task = Task.builder().id(1).type(TaskType.builder().id(0).build()).cartography(layer)
        .properties(Map.of(WfsFieldQueries.KEY, raw)).build();

    var published = profile.publish(layer, List.of(task, query),
        Map.of("task/72", TaskDto.builder().id("task/72").wfsReadUrl("/proxy/1/2/WFS-SQL/72").build()),
        schema, canEdit);

    assertThat(published.effectivePanels()).extracting(WfsFieldQueries.Panel::title).containsExactly("Legacy");
  }

  private Task edition(int id, Binding binding) {
    var config = new WfsFieldQueries(2, layer.getId(), schema.featureType(), List.of(binding), null, null);
    return task(id, config);
  }

  private Task edition(int id, List<WfsFieldQueries.Panel> panels) {
    var config = new WfsFieldQueries(2, layer.getId(), schema.featureType(), List.of(), panels, null);
    return task(id, config);
  }

  private Task task(int id, WfsFieldQueries config) {
    var raw = JsonMapper.builder().build().convertValue(config, Map.class);
    return Task.builder().id(id).type(TaskType.builder().id(0).build()).cartography(layer)
        .properties(Map.of(WfsFieldQueries.KEY, raw)).build();
  }

  private WfsFieldQueries.Panel panel(String title) {
    return panelWithKey(title, "id");
  }

  private WfsFieldQueries.Panel panelWithKey(String title, String keyPath) {
    var source = new WfsFieldQueries.Source("Source", 72,
        List.of(new Input("street", "{}street", null, null, null)), "", keyPath,
        List.of(new WfsFieldQueries.Column("ID", "id")));
    return new WfsFieldQueries.Panel(title, new Trigger("manual", List.of(), null, null, null),
        source, source, null);
  }

  private WfsQueryTaskContract.Query contract() {
    return new WfsQueryTaskContract.Query(72, "Portals", "SQL",
        List.of(new WfsQueryTaskContract.Parameter("street", true, "string")));
  }
}
