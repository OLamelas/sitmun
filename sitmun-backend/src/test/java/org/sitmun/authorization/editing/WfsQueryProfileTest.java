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
  private final WfsQueryProfile profile = new WfsQueryProfile(queries, new WfsFieldQueryValidation(),
      mock(WfsActionTaskContract.class));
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

  private Task edition(int id, Binding binding) {
    var config = new WfsFieldQueries(2, layer.getId(), schema.featureType(), List.of(binding), null);
    var raw = JsonMapper.builder().build().convertValue(config, Map.class);
    return Task.builder().id(id).type(TaskType.builder().id(0).build()).cartography(layer)
        .properties(Map.of(WfsFieldQueries.KEY, raw)).build();
  }

  private WfsQueryTaskContract.Query contract() {
    return new WfsQueryTaskContract.Query(72, "Portals", "SQL",
        List.of(new WfsQueryTaskContract.Parameter("street", true, "string")));
  }
}
