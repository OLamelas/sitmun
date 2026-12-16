package org.sitmun.authorization.editing;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.ArgumentMatchers.any;
import static org.sitmun.domain.DomainConstants.Tasks.*;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.sitmun.domain.task.Task;
import org.sitmun.domain.task.parameter.TaskParameterProcessor;
import org.sitmun.domain.task.type.TaskType;
import org.sitmun.infrastructure.variables.SystemVariableResolver;

class WfsQueryTaskContractTest {

  private final TaskParameterProcessor processor = mock(TaskParameterProcessor.class);
  private final SystemVariableResolver variables = mock(SystemVariableResolver.class);
  private final WfsQueryTaskContract contract = new WfsQueryTaskContract(processor, variables);

  @BeforeEach
  void setUp() {
    when(variables.getAvailableVariables()).thenReturn(Map.of());
    when(processor.parse(any())).thenReturn(List.of());
  }

  @ParameterizedTest
  @ValueSource(
      strings = {
        "application/json",
        "application/geo+json",
        "application/xml",
        "text/xml",
        "application/atom+xml",
        ""
      })
  void acceptsJsonAndXmlResponses(String mime) {
    assertThat(contract.describe(task(mime))).isNotNull();
  }

  @ParameterizedTest
  @ValueSource(strings = {"image/png", "application/pdf", "text/csv"})
  void rejectsResponsesWithoutAPathContract(String mime) {
    assertThat(contract.describe(task(mime))).isNull();
  }

  @Test
  void acceptsAWebApiQueryWithoutAnAllowlistFlag() {
    assertThat(contract.describe(task("application/xml"))).isNotNull();
  }

  private Task task(String mime) {
    Map<String, Object> properties = new HashMap<>();
    properties.put(PROPERTY_COMMAND, "https://api.example.com/data");
    properties.put(PROPERTY_SCOPE, SCOPE_WEB_API_QUERY);
    properties.put(PROPERTY_MIME_TYPE, mime);
    return Task.builder()
        .id(1)
        .name("Catastro")
        .type(TaskType.builder().id(TASK_TYPE_ID_QUERY).build())
        .properties(properties)
        .build();
  }
}
