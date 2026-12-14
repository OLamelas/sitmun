package org.sitmun.authorization.editing;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.sitmun.authorization.editing.WfsFieldQueries.*;

class WfsQueryDependenciesTest {
  @Test
  void deduplicatesIdenticalBindings() {
    var portal = binding("portal", "street", "portal", 2);
    assertThat(WfsQueryDependencies.active(List.of(portal, portal))).containsExactly(portal);
  }

  @Test
  void removesConflictsAndTheirDependentsWhileKeepingUnrelatedBindings() {
    var portal = binding("portal", "street", "portal", 2);
    var conflict = binding("portal", "street", "portal", 3);
    var floor = binding("floor", "portal", "floor", 4);
    var city = binding("city", null, "city", 5);
    assertThat(WfsQueryDependencies.active(List.of(portal, conflict, floor, city))).containsExactly(city);
  }

  @Test
  void removesCyclesAcrossEditionTasksAndAllowsTemporarySearchWritingItsOwnField() {
    var street = binding("street", "portal", "street", 1);
    var portal = binding("portal", "street", "portal", 2);
    var search = new Binding("city", 3,
        List.of(new Input("q", null, true, null, null)), new Trigger("manual", null, null, null, null),
        new Result("select", "", "name", List.of(new Target("{}city", "code"))));
    assertThat(WfsQueryDependencies.active(List.of(street, portal, search))).containsExactly(search);
  }

  @Test
  void checksEveryDestinationAndDeduplicatesAcrossTaskIds() {
    var multi = new Binding("multi-a", 2, List.of(new Input("q", "{}street", null, null, null)),
        new Trigger("manual", null, null, null, null), new Result("fill", "", null,
            List.of(new Target("{}portal", "portal"), new Target("{}name", "name"))));
    var same = new Binding("multi-b", 2, multi.inputs(), multi.trigger(), multi.result());
    var conflict = new Binding("other", 3, List.of(), new Trigger("manual", null, null, null, null),
        new Result("fill", "", null, List.of(new Target("{}name", "value"))));
    var dependent = new Binding("dependent", 4, List.of(new Input("q", "{}portal", null, null, null)),
        new Trigger("manual", null, null, null, null), new Result("fill", "", null,
            List.of(new Target("{}dependent", "value"))));
    assertThat(WfsQueryDependencies.active(List.of(multi, same, conflict, dependent))).isEmpty();
    assertThat(WfsQueryDependencies.active(List.of(multi, same))).containsExactly(multi);
  }

  private Binding binding(String row, String input, String target, int task) {
    return new Binding(row, task,
        input == null ? List.of() : List.of(new Input("q", "{}" + input, null, null, null)),
        new Trigger("manual", null, null, null, null),
        new Result("select", "", "name", List.of(new Target("{}" + target, "code"))));
  }
}
