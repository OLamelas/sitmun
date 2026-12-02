package org.sitmun.authorization.editing;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.sitmun.administration.service.database.DatabaseConnectionService;
import org.sitmun.authorization.editing.WfsFieldQueries.Source;
import org.sitmun.authorization.proxy.dto.ConfigProxyDto;
import org.sitmun.authorization.proxy.service.ProxyConfigurationService;
import org.sitmun.authorization.proxy.service.RequestCoordinates;
import org.sitmun.authorization.proxy.protocols.wms.WmsPayloadDto;
import org.sitmun.domain.application.Application;
import org.sitmun.domain.task.Task;
import org.sitmun.domain.territory.Territory;
import tools.jackson.databind.json.JsonMapper;

class WfsActionSourceReaderTest {
  private final JsonMapper json = JsonMapper.builder().build();

  @Test
  void usesEmptyPathForRootAndDotPathsForPropertiesAndArrayIndexes() throws Exception {
    var response = json.readTree("""
        {"$":{"id":"0012"},"data":{"rows":[{"id":"0013"}]}}
        """);

    assertThat(WfsActionSourceReader.at(response, "")).isSameAs(response);
    assertThat(WfsActionSourceReader.at(response, "$").get("id").asText()).isEqualTo("0012");
    assertThat(WfsActionSourceReader.at(response, "data.rows.0.id").asText()).isEqualTo("0013");
  }

  @Test
  void rejectsApiActionSourcesWithoutACompletenessDeclaration() {
    var configuration = mock(ProxyConfigurationService.class);
    var database = mock(DatabaseConnectionService.class);
    var http = mock(WfsMetadataResolver.class);
    var coordinates = new RequestCoordinates();
    coordinates.setApplication(Application.builder().id(1).build());
    coordinates.setTerritory(Territory.builder().id(2).build());
    when(configuration.getConfiguration(any(), anyLong(), any()))
        .thenReturn(ConfigProxyDto.builder().payload(WmsPayloadDto.builder().uri("https://example.test/data").build()).build());
    var reader = new WfsActionSourceReader(configuration, database, http, json);

    assertThatThrownBy(() -> reader.rows(new Source("API", 7, List.of(), "rows", "id", List.of()),
        Task.builder().id(7).build(), Map.of(), coordinates))
        .isInstanceOf(IllegalArgumentException.class)
        .hasMessageContaining("completeness is not declared");
    verifyNoInteractions(http);
  }
}
